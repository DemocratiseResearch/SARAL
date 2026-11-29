import { afterEach, beforeEach, describe, expect, jest, mock, spyOn, test } from "bun:test";
import { setImmediate as flush } from "node:timers/promises";

const getAuthHeader = mock();
mock.module("./client", () => ({
  BASE_URL: "https://saral.test",
  getAuthHeader,
}));
const { createSSEConnection } = await import("./sse");

const encoder = new TextEncoder();
let fetchMock;
let onEvent;
let onError;
let handles;

function endedStream(...chunks) {
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  }));
}

function connect(options) {
  const handle = createSSEConnection("/events", onEvent, onError, options);
  handles.push(handle);
  return handle;
}

async function advanceTimersByTime(milliseconds) {
  jest.advanceTimersByTime(milliseconds);
  await flush();
}

beforeEach(() => {
  jest.useFakeTimers();
  handles = [];
  onEvent = mock();
  onError = mock();
  getAuthHeader.mockReset();
  getAuthHeader.mockResolvedValue({ Authorization: "Bearer test-token" });
  fetchMock = spyOn(globalThis, "fetch").mockImplementation(async (_url, { signal }) => {
    // An open response stays pending until close() aborts the mocked fetch body.
    return new Response(new ReadableStream({
      start(controller) {
        signal.addEventListener("abort", () => {
          controller.error(new DOMException("Aborted", "AbortError"));
        }, { once: true });
      },
    }));
  });
});

afterEach(async () => {
  for (const handle of handles) handle.close();
  await flush();
  jest.useRealTimers();
  mock.restore();
});

describe("natural stream closure", () => {
  test("opens the initial connection with authentication and no replay header", async () => {
    connect();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("https://saral.test/events");
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ Authorization: "Bearer test-token" });
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(false);
  });

  test("reconnects after one second with the default zero 404 retries", async () => {
    fetchMock.mockResolvedValueOnce(endedStream());
    connect();
    await flush();
    await advanceTimersByTime(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await advanceTimersByTime(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getAuthHeader).toHaveBeenCalledTimes(2);
    expect(onError).not.toHaveBeenCalled();
  });

  test("reconnects after repeated empty EOFs without spinning immediately", async () => {
    for (let index = 0; index < 3; index++) fetchMock.mockResolvedValueOnce(endedStream());
    connect();
    await flush();
    for (let count = 2; count <= 4; count++) {
      await advanceTimersByTime(1000);
      expect(fetchMock).toHaveBeenCalledTimes(count);
    }
    expect(onError).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  test("preserves the latest wire ID across EOFs and refreshes authentication", async () => {
    getAuthHeader.mockResolvedValueOnce({ Authorization: "Bearer first-token" });
    getAuthHeader.mockResolvedValueOnce({ Authorization: "Bearer refreshed-token" });
    fetchMock.mockResolvedValueOnce(endedStream(
      "id: step-",
      '1\ndata: {"step":"parse","status":"processing","message":"Parsing"}\n\n',
      ': keepalive\nid: step-2\ndata: {"step":"parse","status":"completed","message":"Parsed"}\n\n',
    ));
    fetchMock.mockResolvedValueOnce(endedStream('data: {"step":"audio","status":"processing","message":"Audio"}\n\n'));
    connect();
    await flush();
    expect(onEvent.mock.calls.map(([event]) => event.id)).toEqual(["step-1", "step-2"]);
    await advanceTimersByTime(1000);
    expect(fetchMock.mock.calls[1][1].headers).toEqual({
      Authorization: "Bearer refreshed-token", "Last-Event-ID": "step-2",
    });
    await advanceTimersByTime(1000);
    expect(fetchMock.mock.calls[2][1].headers["Last-Event-ID"]).toBe("step-2");
    expect(onEvent.mock.calls[2][0].id).toBe("step-2");
  });

  test("does not track wire IDs when trackLastEventId is disabled", async () => {
    fetchMock.mockResolvedValueOnce(endedStream('id: step-1\ndata: {"step":"brief","status":"completed","message":"Ready"}\n\n'));
    connect({ trackLastEventId: false });
    await flush();
    expect(onEvent.mock.calls[0][0]).not.toHaveProperty("id");
    await advanceTimersByTime(1000);
    expect(fetchMock.mock.calls[1][1].headers).not.toHaveProperty("Last-Event-ID");
  });

  test("keeps event IDs private to each connection handle", async () => {
    fetchMock.mockResolvedValueOnce(endedStream('id: private-step\ndata: {"step":"parse","status":"processing","message":"Parsing"}\n\n'));
    const first = connect();
    await flush();
    first.close();
    connect();
    await flush();
    expect(fetchMock.mock.calls[1][1].headers).not.toHaveProperty("Last-Event-ID");
  });

  test("ignores comments and non-JSON data without interrupting valid events", async () => {
    fetchMock.mockResolvedValueOnce(endedStream(
      ': keepalive\n\ndata: not-json\n\ndata: {"step":"parse","status":"processing","message":"Parsing"}\n\n',
    ));
    connect();
    await flush();
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenCalledWith({ step: "parse", status: "processing", message: "Parsing" });
    expect(onError).not.toHaveBeenCalled();
  });
});

describe("retry ownership", () => {
  test("does not retry a 404 by default", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));
    connect();
    await flush();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0].message).toBe("SSE connection failed: 404");
    expect(jest.getTimerCount()).toBe(0);
  });

  test("bounds 404 retries and retains exponential backoff", async () => {
    for (let index = 0; index < 3; index++) {
      fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));
    }
    connect({ retryOn404: 2, retryOn404DelayMs: 20 });
    await flush();
    await advanceTimersByTime(19);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await advanceTimersByTime(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await advanceTimersByTime(39);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await advanceTimersByTime(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  test("uses the default 800ms backoff for an enabled 404 retry", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));
    connect({ retryOn404: 1 });
    await flush();
    await advanceTimersByTime(799);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await advanceTimersByTime(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onError).not.toHaveBeenCalled();
  });

  test("resets the 404 budget after each successful connection", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));
    fetchMock.mockResolvedValueOnce(endedStream());
    fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));
    fetchMock.mockResolvedValueOnce(endedStream());
    fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));
    connect({ retryOn404: 1, retryOn404DelayMs: 50 });
    await flush();
    await advanceTimersByTime(50);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await advanceTimersByTime(1000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await advanceTimersByTime(50);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    await advanceTimersByTime(1000);
    await advanceTimersByTime(50);
    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(onError).not.toHaveBeenCalled();
  });

  test.each([401, 403, 500])("leaves HTTP %i retrying to the caller", async (status) => {
    fetchMock.mockResolvedValueOnce(new Response("", { status }));
    connect({ retryOn404: 6 });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0].message).toBe(`SSE connection failed: ${status}`);
    expect(jest.getTimerCount()).toBe(0);
  });

  test("reports a missing response body without reconnecting", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null));
    connect();
    await flush();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  test("reports network errors without internal retrying", async () => {
    const error = new TypeError("Network unavailable");
    fetchMock.mockRejectedValueOnce(error);
    connect({ retryOn404: 6 });
    await flush();
    expect(onError).toHaveBeenCalledWith(error);
    expect(jest.getTimerCount()).toBe(0);
  });

  test("stops reconnecting if a later fetch fails", async () => {
    const error = new TypeError("Network unavailable");
    fetchMock.mockResolvedValueOnce(endedStream());
    fetchMock.mockRejectedValueOnce(error);
    connect();
    await flush();
    await advanceTimersByTime(1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledWith(error);
    expect(jest.getTimerCount()).toBe(0);
  });

  test("reports a reader failure without internal retrying", async () => {
    const error = new Error("Broken reader");
    fetchMock.mockResolvedValueOnce(new Response(new ReadableStream({ start(c) { c.error(error); } })));
    connect();
    await flush();
    expect(onError).toHaveBeenCalledWith(error);
    expect(jest.getTimerCount()).toBe(0);
  });

  test("reports an authentication failure before issuing a request", async () => {
    const error = new Error("Token unavailable");
    getAuthHeader.mockRejectedValueOnce(error);
    connect();
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(error);
  });

  test("keeps AbortError silent", async () => {
    fetchMock.mockRejectedValueOnce(new DOMException("Aborted", "AbortError"));
    connect();
    await flush();
    expect(onError).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  test("also stops on HTTP failure when no error callback is supplied", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 500 }));
    handles.push(createSSEConnection("/events", onEvent));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe("close", () => {
  test("prevents requests while authentication is still pending", async () => {
    let resolve;
    getAuthHeader.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    connect().close();
    resolve({ Authorization: "Bearer late-token" });
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  test("ignores an HTTP response that arrives after closing", async () => {
    let resolve;
    fetchMock.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const handle = connect();
    await flush();
    handle.close();
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    resolve(new Response(null, { status: 500 }));
    await flush();
    expect(onError).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  test("prevents reconnecting during the normal EOF delay", async () => {
    fetchMock.mockResolvedValueOnce(endedStream());
    const handle = connect();
    await flush();
    handle.close();
    await advanceTimersByTime(1000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  test("prevents retrying during 404 backoff", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));
    const handle = connect({ retryOn404: 2, retryOn404DelayMs: 50 });
    await flush();
    handle.close();
    await advanceTimersByTime(50);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  test("aborts an active stream and is idempotent", async () => {
    const handle = connect();
    await flush();
    handle.close();
    handle.close();
    await flush();
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    expect(onError).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  test("ignores a reader result already pending when the handle closes", async () => {
    let controller;
    fetchMock.mockResolvedValueOnce(new Response(new ReadableStream({
      start(value) { controller = value; },
    })));
    const handle = connect();
    await flush();
    handle.close();
    controller.enqueue(encoder.encode('data: {"step":"late","status":"processing","message":"Late"}\n\n'));
    controller.close();
    await flush();
    expect(onEvent).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });

  test("does not deliver further buffered events after a callback closes the handle", async () => {
    fetchMock.mockResolvedValueOnce(endedStream(
      'data: {"step":"pipeline","status":"completed","message":"Done"}\n\ndata: {"step":"late","status":"processing","message":"Late"}\n\n',
    ));
    let handle;
    onEvent.mockImplementation(() => handle.close());
    handle = connect();
    await flush();
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });
});
