import { describe, expect, it } from "vitest";
import { presetSettings, presets, surfaces } from "./model";

describe("3D generation presets", () => {
  it("uses verified resolutions and checkpoint capabilities per engine", () => {
    expect(presetSettings("Preview", "single")).toMatchObject({ ...presets.Preview, checkpoint: true });
    expect(presetSettings("High Quality", "multi")).toMatchObject({ resolution: 1024, checkpoint: false });
    expect(presetSettings("Preview", "tripo")).toMatchObject({ resolution: 128, textureSize: 512, checkpoint: false });
    expect(presetSettings("Ultra", "tripo")).toMatchObject({ resolution: 256, textureSize: 2048 });
  });

  it("fits experimental multi-image conditioning into the MLX preview budget", () => {
    expect(presetSettings("Preview", "mlx-multi")).toMatchObject({
      resolution: 512, textureSize: 512, steps: 8, quantization: 4, checkpoint: true, multiImage: true,
    });
    expect(presetSettings("High Quality", "mlx-multi")).toMatchObject({ resolution: 512, textureSize: 1024 });
    expect(presetSettings("Preview", "single").multiImage).toBeUndefined();
  });

  it("keeps an opaque Statue preset and uniforms independent of inference", () => {
    expect(presetSettings("Statue", "single")).toMatchObject({ opaque: true, simplify: true, holeFill: false });
    expect(surfaces.Original).toBeUndefined();
    expect(surfaces.Bronze.metalness).toBeGreaterThan(surfaces.Clay.metalness);
  });
});
