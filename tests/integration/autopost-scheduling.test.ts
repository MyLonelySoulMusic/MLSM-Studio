// @vitest-environment node
import { expect, it } from "vitest";
import { createServer } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";

it("sends schedules to WordPress, persists them, and retries only failed destinations", async () => {
  const directory = await mkdtemp(join(tmpdir(), "autopost-schedule-"));
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  const cloudRequests: Array<{ path: string; authorization: string | undefined }> = [];
  const cloudPath = "/wp/v2/sites/12345";
  const cloudDomainPath = "/wp/v2/sites/example.wordpress.com";
  let failSecond = true;
  const wordpress = createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.url!.startsWith(cloudPath) || request.url!.startsWith(cloudDomainPath)) {
      cloudRequests.push({ path: request.url!, authorization: request.headers.authorization });
      if (request.url!.includes("/users/me")) { response.end('{"name":"Cloud author","roles":["author"]}'); return; }
      if (request.url!.includes("/categories")) { response.end('[{"id":7,"name":"Music","slug":"music"}]'); return; }
    }
    if (request.method !== "POST") { response.end("[]"); return; }
    let body = "";
    for await (const chunk of request) body += chunk;
    const parsed = JSON.parse(body);
    posts.push({ path: request.url!, body: parsed });
    if (request.url!.startsWith("/two") && failSecond) {
      response.statusCode = 500;
      response.end(JSON.stringify({ message: "Temporary failure" }));
    } else {
      response.end(JSON.stringify({ id: posts.length, status: parsed.status, date_gmt: parsed.date_gmt, link: "https://example.test/post" }));
    }
  });
  let child: ChildProcess | undefined;
  let base = "";
  async function start() {
    const address = wordpress.address() as { port: number };
    const proxyWordPressCom = `
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (input, options) => {
        const url = new URL(input);
        if (url.origin === "https://public-api.wordpress.com") {
          return originalFetch("http://127.0.0.1:${address.port}" + url.pathname + url.search, options);
        }
        return originalFetch(input, options);
      };
    `;
    child = spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(proxyWordPressCom)}`, "tools/autopost/server.mjs"], {
      env: { ...process.env, MLSM_AUTOPOST_PORT: "0", MLSM_AUTOPOST_DATA_DIR: directory },
      stdio: ["ignore", "pipe", "pipe"],
    });
    base = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("AutoPost startup timed out")), 8000);
      child!.once("error", reject);
      child!.once("exit", code => { clearTimeout(timeout); reject(new Error("AutoPost exited: " + code)); });
      child!.stdout!.on("data", chunk => {
        const match = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) { clearTimeout(timeout); resolve(match[0]); }
      });
    });
  }
  async function stop() {
    if (!child || child.exitCode !== null) return;
    const exited = once(child, "exit");
    child.kill("SIGTERM");
    await exited;
  }
  async function api(path: string, body?: unknown, expectedStatus = 200) {
    const response = await fetch(base + "/api/" + path, body === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    expect(response.status).toBe(expectedStatus);
    return response.json();
  }
  try {
    wordpress.listen(0, "127.0.0.1");
    await once(wordpress, "listening");
    const port = (wordpress.address() as { port: number }).port;
    await start();
    let state;
    for (const name of ["one", "two"]) {
      state = await api("blogs", { name, siteUrl: `http://127.0.0.1:${port}/${name}`, username: "test", password: "test", defaultStatus: "draft" });
    }
    const ids = state.blogs.map((blog: { id: string }) => blog.id);
    await api("import", {
      document: { articles: [{ title: "Future", content: "<p>Body</p>", status: "future", date_gmt: "2099-01-10T14:30:00" }] },
      blogIdsByArticle: [ids],
    });
    state = (await api("publish-next", {})).state;
    expect(state.queue[0].status).toBe("failed");
    expect(state.queue[0].blogResults[ids[0]].status).toBe("scheduled");
    expect(posts[0].body).toMatchObject({ status: "future", date_gmt: "2099-01-10T14:30:00" });
    failSecond = false;
    await api(`queue/${state.queue[0].id}/retry`, {});
    state = (await api("publish-next", {})).state;
    expect(posts.filter(post => post.path.startsWith("/one"))).toHaveLength(1);
    expect(state.queue[0]).toMatchObject({ status: "scheduled", scheduledAt: "2099-01-10T14:30:00Z" });
    expect(state.summary.scheduled).toBe(1);
    await stop();
    await start();
    expect((await api("state")).queue[0].status).toBe("scheduled");
    await api("publish-next", {});
    expect(posts).toHaveLength(3);
    await api("import", { document: [{ title: "Normal", content: "Body" }], blogIdsByArticle: [[ids[0]]] });
    await api("publish-next", {});
    expect(posts[3].body.status).toBe("draft");
    expect(posts[3].body).not.toHaveProperty("date_gmt");

    const accessToken = "autopost|test%token";
    const restApiUrl = `https://public-api.wordpress.com${cloudPath}`;
    const cloudBlog = { provider: "wordpress-com", siteUrl: `${restApiUrl}/posts`, accessToken };
    expect(await api("blogs/test", { ...cloudBlog, accessToken: "test\r\nHeader: invalid" }, 400)).toMatchObject({ error: expect.stringContaining("access token OAuth") });
    for (const siteUrl of ["https://example.wordpress.com", "12345", cloudBlog.siteUrl]) {
      expect(await api("blogs/test", { ...cloudBlog, siteUrl })).toMatchObject({ ok: true, name: "Cloud author" });
    }
    const saved = await api("blogs", cloudBlog);
    const cloud = saved.blogs[2];
    expect(cloud).toMatchObject({ provider: "wordpress-com", siteUrl: restApiUrl, restApiUrl, hasAccessToken: true, hasPassword: false, categories: [{ id: 7, name: "Music" }] });
    expect(cloud).not.toHaveProperty("accessToken");
    expect(await readFile(join(directory, "state.json"), "utf8")).not.toContain(accessToken);

    await stop();
    await start();
    expect(await api("blogs/test", { id: cloud.id })).toMatchObject({ ok: true, name: "Cloud author" });
    expect(await api(`blogs/${cloud.id}/access-token`, {})).toEqual({ accessToken });
    expect((await api("blogs/categories/refresh-all", {})).results[2]).toMatchObject({ ok: true, endpoint: `https://public-api.wordpress.com${cloudPath}/categories` });
    await api("import", {
      document: [{ title: "Cloud future", content: "Body", status: "future", date_gmt: "2099-01-10T16:30:00" }],
      blogIdsByArticle: [[cloud.id]], categoriesByArticle: [{ [cloud.id]: [7] }],
    });
    const cloudPost = (await api("publish-next", {})).state.queue.at(-1);
    expect(cloudPost.blogResults[cloud.id].status).toBe("scheduled");
    expect(posts.at(-1)).toMatchObject({ path: `${cloudPath}/posts`, body: { status: "future", date_gmt: "2099-01-10T16:30:00", categories: [7] } });
    expect(cloudRequests.map((request) => request.path.split("?")[0])).toEqual([
      `${cloudDomainPath}/users/me`, `${cloudPath}/users/me`,
      `${cloudPath}/users/me`, `${cloudPath}/categories`, `${cloudPath}/users/me`, `${cloudPath}/categories`, `${cloudPath}/posts`,
    ]);
    expect(cloudRequests.every((request) => request.authorization === `Bearer ${accessToken}`)).toBe(true);
  } finally {
    await stop();
    await new Promise<void>(resolve => wordpress.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
}, 20000);
