import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useThreeDModel } from "./useThreeDModel";

const backend = vi.hoisted(() => ({
  downloadExport: vi.fn(),
  readJob: vi.fn(),
  startJob: vi.fn(),
}));

vi.mock("./model", () => ({
  ...backend,
  active: () => false,
  importGlb: vi.fn(),
  localThreeD: () => true,
  native: () => false,
  readHost: async () => null,
  readLibrary: async () => [],
}));

afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

describe("browser 3D export", () => {
  it("downloads a completed export once even if a poll races the start response", async () => {
    vi.useFakeTimers();
    let accept: (id: string) => void = () => {};
    backend.startJob.mockImplementation(() => new Promise<string>(resolve => { accept = resolve; }));
    backend.readJob.mockResolvedValue(null);
    const { result } = renderHook(useThreeDModel);
    await act(async () => {});
    let started: Promise<void> | undefined;
    act(() => { started = result.current.run({ action: "export" }); });

    backend.readJob.mockResolvedValue({
      id: "next", action: "export", state: "completed", result: { bytes: 42, fileName: "model.glb" },
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(backend.downloadExport).not.toHaveBeenCalled();

    await act(async () => { accept("next"); await started; });
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    expect(backend.downloadExport).toHaveBeenCalledExactlyOnceWith("next", "model.glb");
    expect(result.current.busy).toBe(false);
  });
});
