import { describe, expect, it } from "vitest";
import { clampToBounds, lerp, linkEndpoints } from "../../src/ui/geometry";

describe("linkEndpoints", () => {
  it("clips a horizontal link to the left/right edges of each box", () => {
    const { from, to } = linkEndpoints(
      { x: 0, y: 0 },
      { width: 40, height: 20 },
      { x: 100, y: 0 },
      { width: 40, height: 20 },
    );

    expect(from).toEqual({ x: 20, y: 0 });
    expect(to).toEqual({ x: 80, y: 0 });
  });

  it("clips a vertical link to the top/bottom edges of each box", () => {
    const { from, to } = linkEndpoints(
      { x: 0, y: 0 },
      { width: 40, height: 20 },
      { x: 0, y: 100 },
      { width: 40, height: 20 },
    );

    expect(from).toEqual({ x: 0, y: 10 });
    expect(to).toEqual({ x: 0, y: 90 });
  });

  it("clips a diagonal link to whichever edge the line crosses first", () => {
    // From (0,0) towards (100,10): a very shallow line, so it should exit
    // through the box's left/right edge rather than its top/bottom edge.
    const { from } = linkEndpoints(
      { x: 0, y: 0 },
      { width: 40, height: 20 },
      { x: 100, y: 10 },
      { width: 40, height: 20 },
    );

    expect(from.x).toBeCloseTo(20);
    expect(from.y).toBeCloseTo(2);
  });

  it("returns the shared center when both boxes are at the same point", () => {
    const point = { x: 5, y: 5 };
    const { from, to } = linkEndpoints(point, { width: 40, height: 20 }, point, {
      width: 40,
      height: 20,
    });

    expect(from).toEqual(point);
    expect(to).toEqual(point);
  });
});

describe("lerp", () => {
  const from = { x: 0, y: 0 };
  const to = { x: 10, y: 20 };

  it("returns `from` at t=0", () => {
    expect(lerp(from, to, 0)).toEqual(from);
  });

  it("returns `to` at t=1", () => {
    expect(lerp(from, to, 1)).toEqual(to);
  });

  it("returns the midpoint at t=0.5", () => {
    expect(lerp(from, to, 0.5)).toEqual({ x: 5, y: 10 });
  });

  it("clamps negative t to `from`", () => {
    expect(lerp(from, to, -0.3)).toEqual(from);
  });

  it("clamps t above 1 to `to`", () => {
    expect(lerp(from, to, 1.4)).toEqual(to);
  });
});

describe("clampToBounds", () => {
  const size = { width: 40, height: 20 };
  const bounds = { width: 700, height: 400 };

  it("returns the point unchanged when the box is fully within bounds", () => {
    expect(clampToBounds({ x: 350, y: 200 }, size, bounds)).toEqual({ x: 350, y: 200 });
  });

  it("clamps the left edge so the box doesn't cross x=0", () => {
    expect(clampToBounds({ x: 5, y: 200 }, size, bounds)).toEqual({ x: 20, y: 200 });
  });

  it("clamps the right edge so the box doesn't cross x=bounds.width", () => {
    expect(clampToBounds({ x: 690, y: 200 }, size, bounds)).toEqual({ x: 680, y: 200 });
  });

  it("clamps the top edge so the box doesn't cross y=0", () => {
    expect(clampToBounds({ x: 350, y: 5 }, size, bounds)).toEqual({ x: 350, y: 10 });
  });

  it("clamps the bottom edge so the box doesn't cross y=bounds.height", () => {
    expect(clampToBounds({ x: 350, y: 395 }, size, bounds)).toEqual({ x: 350, y: 390 });
  });

  it("clamps both axes at once in a corner", () => {
    expect(clampToBounds({ x: -50, y: -50 }, size, bounds)).toEqual({ x: 20, y: 10 });
  });
});
