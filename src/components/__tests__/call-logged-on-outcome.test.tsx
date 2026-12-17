// @vitest-environment jsdom
// joe, 15 Dec 2026: tapping Call must not log a call. The call is logged only when the rep comes back and
// picks how it went; "Didn't call" logs nothing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";

const calls = vi.hoisted(() => ({ logTapOpened: vi.fn(async () => ({ id: "x" })), logCall: vi.fn(async () => ({ id: "a1" })), setTapOutcome: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/app/actions/direct-email", () => ({ ...calls, setCallNextStep: async () => ({ ok: true }) }));
vi.mock("@/app/actions/contacts", () => ({ deleteActivity: async () => ({}) }));
vi.mock("server-only", () => ({}));

import { TapLogged } from "@/components/email-logged";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Call button", () => {
  it("logs nothing on the tap, and logs the call with its outcome when picked", async () => {
    const r = render(<TapLogged contactId="c1" kind="call" href="tel:+15550100">Call</TapLogged>);
    await act(async () => { fireEvent.click(r.getByText("Call")); });
    expect(calls.logTapOpened).not.toHaveBeenCalled();
    expect(calls.logCall).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(r.getByText(/No answer/i)); });
    expect(calls.logCall).toHaveBeenCalledWith("c1", "no_answer", "");
    expect(r.getByText(/Call logged/)).toBeTruthy();
  });

  it("logs nothing when the rep says they didn't call", async () => {
    const r = render(<TapLogged contactId="c1" kind="call" href="tel:+15550100">Call</TapLogged>);
    await act(async () => { fireEvent.click(r.getByText("Call")); });
    await act(async () => { fireEvent.click(r.getByText(/Didn't call/)); });
    expect(calls.logCall).not.toHaveBeenCalled();
    expect(r.queryByText(/Didn't call/)).toBeNull();
  });

  it("still logs a text on tap (with Undo)", async () => {
    const r = render(<TapLogged contactId="c1" kind="text" href="sms:+15550100">Text</TapLogged>);
    await act(async () => { fireEvent.click(r.getByText("Text")); });
    expect(calls.logTapOpened).toHaveBeenCalledWith("c1", "text", undefined, undefined);
  });
});
