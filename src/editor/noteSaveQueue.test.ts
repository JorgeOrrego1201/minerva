import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoteSaveQueue } from "./noteSaveQueue";

function deferred() {
  let resolve!: () => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup() {
  const state = { text: "", writes: [] as string[], errors: 0, superseded: [] as boolean[] };
  let write = async (_text: string): Promise<void> => {};
  const queue = new NoteSaveQueue<string, void>({
    capture: () => state.text,
    write: (text) => {
      state.writes.push(text);
      return write(text);
    },
    onSaved: (_draft, _result, superseded) => {
      state.superseded.push(superseded);
    },
    onError: () => {
      state.errors++;
    },
  });
  const type = (text: string) => {
    state.text = text;
    queue.markDirty();
  };
  return { state, queue, type, setWrite: (fn: typeof write) => (write = fn) };
}

describe("NoteSaveQueue", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("agrupa las ediciones seguidas en un solo guardado", async () => {
    const { state, queue, type } = setup();
    type("a");
    await vi.advanceTimersByTimeAsync(300);
    type("ab");
    await vi.advanceTimersByTimeAsync(449);
    expect(state.writes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(state.writes).toEqual(["ab"]);
    expect(queue.isDirty()).toBe(false);
  });

  it("flush espera el guardado en curso y guarda lo escrito mientras tanto", async () => {
    const { state, queue, type, setWrite } = setup();
    const first = deferred();
    setWrite(() => first.promise);
    type("a");
    await vi.advanceTimersByTimeAsync(450);

    type("ab");
    let done = false;
    const flushed = queue.flush().then((ok) => {
      done = true;
      return ok;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    expect(state.writes).toEqual(["a"]);

    setWrite(async () => {});
    first.resolve();
    expect(await flushed).toBe(true);
    expect(state.writes).toEqual(["a", "ab"]);
    expect(state.superseded).toEqual([true, false]);
  });

  it("sigue pendiente si falla y flush lo reintenta", async () => {
    const { state, queue, type, setWrite } = setup();
    setWrite(async () => {
      throw new Error("disco lleno");
    });
    type("a");
    await vi.advanceTimersByTimeAsync(450);
    expect(state.errors).toBe(1);
    expect(queue.isDirty()).toBe(true);
    expect(await queue.flush()).toBe(false);

    setWrite(async () => {});
    expect(await queue.flush()).toBe(true);
    expect(queue.isDirty()).toBe(false);
  });

  it("tras reset, una respuesta tardía no afecta a la nota nueva", async () => {
    const { state, queue, type, setWrite } = setup();
    const old = deferred();
    setWrite(() => old.promise);
    type("vieja");
    await vi.advanceTimersByTimeAsync(450);
    queue.reset();
    setWrite(async () => {});
    type("nueva");
    const flushed = queue.flush();
    old.reject(new Error("tarde"));
    expect(await flushed).toBe(true);
    expect(state.writes).toEqual(["vieja", "nueva"]);
    expect(state.errors).toBe(0);
  });
});
