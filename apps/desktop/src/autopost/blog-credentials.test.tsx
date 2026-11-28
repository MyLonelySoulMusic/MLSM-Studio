import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BlogCard } from "./AutoPostApp";
const reveal = vi.hoisted(() => vi.fn());
vi.mock("./api", () => ({ api: { revealBlogPassword: reveal } }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const blog = { id: "blog-test", name: "Test", siteUrl: "https://example.com", username: "author", defaultStatus: "draft" as const, hasPassword: true, categories: [], categoriesSyncedAt: null };
function mount() { render(<BlogCard blog={blog} language="it" busy={false} onEdit={vi.fn()} onRefresh={vi.fn()} onCopy={vi.fn()} onRemove={vi.fn()} />); }
it("fetches the credential only on request and hides it again", async () => {
 reveal.mockResolvedValue({ password: "test-credential" }); mount(); expect(reveal).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button", { name: "Mostra password" }));
 expect(await screen.findByDisplayValue("test-credential")).toBeInTheDocument();
 fireEvent.click(screen.getByRole("button", { name: "Nascondi password" }));
 expect(screen.queryByDisplayValue("test-credential")).not.toBeInTheDocument();
});
it("copies full configuration for the selected blog without rendering its secret", async () => {
 const writeText = vi.fn().mockResolvedValue(undefined); Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
 reveal.mockResolvedValue({ password: "test-credential" }); mount();
 fireEvent.click(screen.getByRole("button", { name: "Copia configurazione" }));
 await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
 expect(reveal).toHaveBeenCalledWith("blog-test");
 expect(JSON.parse(writeText.mock.calls[0]![0])).toMatchObject({ siteUrl: blog.siteUrl, username: "author", applicationPassword: "test-credential", defaultStatus: "draft", restApiUrl: "https://example.com/wp-json/wp/v2" });
 expect(screen.queryByDisplayValue("test-credential")).not.toBeInTheDocument();
});
