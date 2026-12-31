import { describe, expect, it } from "vitest";
import { typeName } from "./editor/catalog";
import { ogenMessage } from "./labels";

describe("ogenMessage", () => {
  it("names the block by its title instead of its id", () => {
    expect(ogenMessage("marketing: invalid broadcast input: block button (3f2a-91): label is required", typeName)).toBe("Button: label is required");
    expect(ogenMessage("block releaseItem: title is required", typeName)).toBe("Release item: title is required");
    expect(ogenMessage("marketing: invalid broadcast input: block video (v1): this block type can't be sent by email", typeName)).toBe(
      "video: this block type can't be sent by email",
    );
  });

  it("keeps a message that isn't about a block", () => {
    expect(ogenMessage("content: not a JSON array of blocks", typeName)).toBe("Content: not a JSON array of blocks");
    expect(ogenMessage("Nobody in Everyone would get it.", typeName)).toBe("Nobody in Everyone would get it.");
  });
});
