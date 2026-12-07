import { absoluteMediaUrl, getApiBase, mediaUrl } from "./apiUrls";
import { csvCell } from "./csv";
import { readStoredArray, writeBrowserStorage } from "./browserStorage";

describe("store URLs", () => {
  test("stay same-origin in production, including with a stale env override", () => {
    expect(getApiBase(undefined, "production")).toBe("/api");
    expect(getApiBase("https://old.example", "production")).toBe("/api");
  });

  test("accept a valid, credential-free local backend origin only in development", () => {
    expect(getApiBase(" http://localhost:8000/api/ ", "development")).toBe("http://localhost:8000/api");
    expect(getApiBase("http://example:pass@localhost", "development")).toBe("/api");
    expect(getApiBase("undefined", "development")).toBe("/api");
  });

  test("export absolute image URLs from the site or configured API origin", () => {
    expect(mediaUrl("products/board #1.jpg")).toBe("/api/media/products/board%20%231.jpg");
    expect(absoluteMediaUrl("products/board.jpg", "https://shop.example")).toBe("https://shop.example/api/media/products/board.jpg");
    expect(absoluteMediaUrl("products/board.jpg", "https://shop.example", "http://localhost:8000/api")).toBe("http://localhost:8000/api/media/products/board.jpg");
    expect(absoluteMediaUrl("https://supplier.example/board.jpg", "https://shop.example")).toBe("https://supplier.example/board.jpg");
    expect(absoluteMediaUrl("", "https://shop.example")).toBe("");
  });

  test("quotes CSV cells and leaves untrusted formulas as text", () => {
    expect(csvCell('board, "large"')).toBe('"board, ""large"""');
    expect(csvCell(" =SUM(A1)")).toBe('"\' =SUM(A1)"');
    expect(csvCell(2)).toBe('"2"');
  });
});

test("corrupt or incompatible browser storage does not break the storefront", () => {
  writeBrowserStorage("localStorage", "test-cart", "{broken");
  expect(readStoredArray("localStorage", "test-cart")).toEqual([]);
  writeBrowserStorage("localStorage", "test-cart", "{}");
  expect(readStoredArray("localStorage", "test-cart")).toEqual([]);
  writeBrowserStorage("localStorage", "test-cart", '["item"]');
  expect(readStoredArray("localStorage", "test-cart")).toEqual(["item"]);
  writeBrowserStorage("localStorage", "test-cart", null);
});
