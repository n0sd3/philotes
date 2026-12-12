// The login step machine of one connection. The bridge drives the steps (fields, cookies, a QR or code to show, a
// wait); they are mapped to ConnectionLoginStep so the screens never see the bridge's names. The bridge's login id
// stays here. Values the owner submits are a trust boundary: checked against the current step before forwarding.
import type { ConnectionLogin, ConnectionLoginField, ConnectionLoginFlow, ConnectionLoginStep } from "@philotes/shared";
import type { FastifyBaseLogger } from "fastify";
import WebSocket from "ws";
import { ChannelLoginError } from "../types.js";
import { ERRCODE, MatrixHttpError, provision, type Provisioning } from "./http.js";
import { MATRIX_LIMITS } from "./networks.js";

type BridgeField = { type?: string; id?: string; name?: string; description?: string; options?: string[] };
type BridgeCookie = { id?: string; required?: boolean; sources?: Array<{ cookie_domain?: string }> };
export type BridgeStep = {
  login_id?: string;
  type?: string;
  step_id?: string;
  instructions?: string;
  user_input?: { fields?: BridgeField[] };
  cookies?: { url?: string; fields?: BridgeCookie[] };
  display_and_wait?: { type?: string; data?: string };
};
export type WhoAmI = { login_flows?: Array<{ id?: string; name?: string; description?: string }>; logins?: Array<{ id?: string; name?: string }> };

const FIELD_TYPES: Record<string, ConnectionLoginField["type"]> = {
  password: "password",
  phone_number: "phone",
  email: "email",
  "2fa_code": "code",
  token: "code",
  select: "select",
};
const DISPLAYS = new Set(["qr", "code", "emoji", "nothing"]);

export type LoginOptions = {
  provisioning: Provisioning;
  log: FastifyBaseLogger;
  /** A new step, a renewed QR, done or an error: the screens refetch. */
  onChange: () => void;
  /** The bridge says the login is complete: confirms it (status "connected"); resolves to the account's name. */
  onDone: () => Promise<string | null>;
  /** The connection is already confirmed as logged in. */
  connected: () => boolean;
};

/** Why the bridge dropped a login: status and code only, never a body. */
const reasonOf = (error: MatrixHttpError) => [error.status ?? error.transport, error.errcode].filter(Boolean).join(" ");
const isClientError = (error: unknown): error is MatrixHttpError =>
  error instanceof MatrixHttpError && error.status !== null && error.status >= 400 && error.status < 500 && error.status !== 429;

export function visibleFlows(whoami: WhoAmI, hidden: string[]): ConnectionLoginFlow[] {
  return (whoami.login_flows ?? [])
    .filter((f): f is { id: string; name?: string; description?: string } => typeof f.id === "string" && !hidden.includes(f.id))
    .map((f) => ({ id: f.id, name: f.name || f.id, description: f.description || null }));
}

export class LoginMachine {
  private flows: ConnectionLoginFlow[] | null = null;
  private step: ConnectionLoginStep | null = null;
  private loginId: string | null = null;
  /** The bridge's fields of the current interactive step, to check submitted values against. */
  private expected: { kind: "user_input" | "cookies"; fields: Array<{ id: string; required: boolean; options: string[] | null }> } | null = null;
  /** Bumped by every start and cancel: background work of an older login stops touching state. */
  private generation = 0;
  private starting: Promise<ConnectionLogin> | null = null;
  private aborter = new AbortController();
  private socket: WebSocket | null = null;
  private socketTimer: NodeJS.Timeout | null = null;

  constructor(private readonly options: LoginOptions) {}

  private get network() {
    return this.options.provisioning.network;
  }

  setFlows(whoami: WhoAmI): void {
    this.flows = this.network.api === "v1" ? [{ id: "qr", name: "QR code", description: null }] : visibleFlows(whoami, this.network.hiddenFlows);
  }

  async get(): Promise<ConnectionLogin> {
    if (!this.flows) this.setFlows(this.network.api === "v1" ? {} : await this.whoami());
    return { flows: this.flows!, step: this.step };
  }

  /** Bridge v1: the network section of GET /ping (older builds capitalise its name). */
  async ping(): Promise<{ logged_in?: boolean; id?: unknown; username?: unknown } | undefined> {
    const ping = await provision<Record<string, { logged_in?: boolean; id?: unknown; username?: unknown }>>(this.options.provisioning, { path: "/ping" });
    return ping.discord ?? ping.Discord;
  }

  whoami(): Promise<WhoAmI> {
    return provision<WhoAmI>(this.options.provisioning, { path: "/whoami" });
  }

  /** Concurrent starts share one: a second one must not open another login process on the bridge. */
  start(flowId: string): Promise<ConnectionLogin> {
    if (this.starting) return this.starting;
    const starting = this.begin(flowId).finally(() => {
      if (this.starting === starting) this.starting = null;
    });
    this.starting = starting;
    return starting;
  }

  /** Everything is checked before the login in progress is dropped: a refused start leaves it as it was. */
  private async begin(flowId: string): Promise<ConnectionLogin> {
    const before = this.generation;
    let loggedIn: boolean;
    if (this.network.api === "v1") {
      if (flowId !== "qr") throw new ChannelLoginError("LOGIN_VALUES_INVALID", "flowId");
      loggedIn = !!(await this.ping())?.logged_in;
    } else {
      const whoami = await this.whoami();
      this.setFlows(whoami);
      loggedIn = (whoami.logins ?? []).length > 0;
      if (!loggedIn && !this.flows!.some((f) => f.id === flowId)) throw new ChannelLoginError("LOGIN_VALUES_INVALID", "flowId");
    }
    if (loggedIn && this.options.connected()) throw new ChannelLoginError("LOGIN_ALREADY_DONE");
    // Cancelled (or stopped) while checking: nothing starts.
    if (this.generation !== before) return this.get();
    const generation = this.reset();
    this.step = null;
    // The bridge holds a login this connection never confirmed (the confirmation failed): confirm it again.
    if (loggedIn) await this.done(generation);
    else if (this.network.api === "v1") await this.discordQr(generation);
    else await this.call(generation, { method: "POST", path: "/login/start/{flow}", params: { flow: flowId }, body: {} });
    return this.get();
  }

  async submit(stepId: string, values: Record<string, string>): Promise<ConnectionLogin> {
    const step = this.step;
    const expected = this.expected;
    if (!step || !("stepId" in step) || step.stepId !== stepId || !expected || !this.loginId) throw new ChannelLoginError("LOGIN_STEP_STALE");
    checkValues(expected.fields, values);
    const generation = this.generation;
    this.expected = null;
    try {
      await this.call(generation, {
        method: "POST",
        path: "/login/step/{login}/{step}/{kind}",
        params: { login: this.loginId, step: stepId, kind: expected.kind },
        body: values,
      });
    } catch (error) {
      // The bridge could not be reached: the same step may be submitted again.
      if (generation === this.generation && this.step === step) this.expected = expected;
      throw error;
    }
    return this.get();
  }

  /** Abandons the login in progress (idempotent); also called by stop. */
  cancel(): void {
    this.reset();
    // A start under way gives up (it sees the new generation); the next start is a new one.
    this.starting = null;
    this.step = null;
  }

  private reset(): number {
    this.aborter.abort();
    this.aborter = new AbortController();
    if (this.socketTimer) clearTimeout(this.socketTimer);
    this.socketTimer = null;
    this.socket?.removeAllListeners();
    this.socket?.on("error", () => undefined);
    this.socket?.terminate();
    this.socket = null;
    this.loginId = null;
    this.expected = null;
    return ++this.generation;
  }

  /** One bridge call of the current login. A 4xx means the bridge dropped the login: an "error" step, not a throw. */
  private async call(generation: number, req: Parameters<typeof provision>[1]): Promise<void> {
    let next: BridgeStep;
    try {
      next = await provision<BridgeStep>(this.options.provisioning, { ...req, signal: this.aborter.signal });
    } catch (error) {
      if (generation !== this.generation) return;
      if (!isClientError(error)) throw error;
      this.setStep({ type: "error", reason: reasonOf(error) });
      return;
    }
    if (generation === this.generation) await this.apply(generation, next);
  }

  private setStep(step: ConnectionLoginStep | null): void {
    this.step = step;
    this.options.onChange();
  }

  private async apply(generation: number, next: BridgeStep): Promise<void> {
    if (next.login_id) this.loginId = next.login_id;
    const stepId = next.step_id ?? "";
    const instructions = next.instructions || null;
    switch (next.type) {
      case "user_input": {
        const fields = (next.user_input?.fields ?? []).filter((f): f is BridgeField & { id: string } => typeof f.id === "string");
        this.expected = { kind: "user_input", fields: fields.map((f) => ({ id: f.id, required: true, options: f.type === "select" ? (f.options ?? []) : null })) };
        this.setStep({
          type: "fields",
          stepId,
          instructions,
          fields: fields.map((f) => ({
            id: f.id,
            name: f.name || f.id,
            type: FIELD_TYPES[f.type ?? ""] ?? "text",
            description: f.description || null,
            options: f.type === "select" ? (f.options ?? []) : [],
          })),
        });
        return;
      }
      case "cookies": {
        const fields = (next.cookies?.fields ?? []).filter((f): f is BridgeCookie & { id: string } => typeof f.id === "string");
        this.expected = { kind: "cookies", fields: fields.map((f) => ({ id: f.id, required: !!f.required, options: null })) };
        this.setStep({
          type: "cookies",
          stepId,
          instructions,
          url: next.cookies?.url || null,
          domain: fields.flatMap((f) => f.sources ?? []).find((s) => s.cookie_domain)?.cookie_domain ?? null,
          fields: fields.map((f) => ({ id: f.id, required: !!f.required })),
        });
        return;
      }
      case "display_and_wait": {
        const display = next.display_and_wait?.type ?? "nothing";
        this.setStep({
          type: "display",
          stepId,
          instructions,
          display: (DISPLAYS.has(display) ? display : "nothing") as "qr",
          data: next.display_and_wait?.data ?? null,
        });
        // The bridge holds the request until something happens: the answer arrives in the background.
        void this.wait(generation, stepId).catch((error: Error) => this.options.log.warn({ err: { message: error.message } }, "matrix login wait failed"));
        return;
      }
      case "complete":
        await this.done(generation);
        return;
      default:
        this.setStep({ type: "error", reason: "unknown_step" });
    }
  }

  /** Success is shown only once the connection is confirmed; otherwise an error step, from which the owner retries. */
  private async done(generation: number, account?: string | null): Promise<void> {
    this.expected = null;
    let name: string | null;
    try {
      name = (await this.options.onDone()) ?? account ?? null;
    } catch (error) {
      this.options.log.warn({ err: { message: (error as Error).message } }, "matrix login finished but could not be confirmed");
      if (generation === this.generation) this.setStep({ type: "error", reason: "not_confirmed" });
      return;
    }
    if (generation === this.generation) this.setStep({ type: "done", account: name });
  }

  private async wait(generation: number, stepId: string): Promise<void> {
    for (let round = 0; round < MATRIX_LIMITS.waitRounds; round++) {
      if (generation !== this.generation || !this.loginId) return;
      let next: BridgeStep;
      try {
        next = await provision<BridgeStep>(this.options.provisioning, {
          method: "POST",
          path: "/login/step/{login}/{step}/display_and_wait",
          params: { login: this.loginId, step: stepId },
          body: {},
          timeoutMs: MATRIX_LIMITS.waitMs,
          signal: this.aborter.signal,
        });
      } catch (error) {
        if (generation !== this.generation) return;
        if (error instanceof MatrixHttpError && error.transport === "timeout") continue;
        this.setStep({ type: "error", reason: error instanceof MatrixHttpError ? reasonOf(error) : "wait_failed" });
        return;
      }
      if (generation !== this.generation) return;
      // A renewed QR is another display step (applied, it starts its own wait); anything else ends this one.
      return this.apply(generation, next);
    }
    if (generation === this.generation) this.setStep({ type: "error", reason: "timed_out" });
  }

  /**
   * Discord (bridge v1): the QR comes over a WebSocket and is renewed every few minutes until scanned. The bridge
   * refuses the secret as a subprotocol: it must go in the Authorization header. Resolves at the first news.
   */
  private discordQr(generation: number): Promise<void> {
    const { matrix, userId } = this.options.provisioning;
    const url = `${matrix.provisioningUrls.discord.replace(/^http/, "ws")}/_matrix/provision/v1/login/qr?user_id=${encodeURIComponent(userId)}`;
    const socket = new WebSocket(url, { headers: { authorization: `Bearer ${matrix.provisioningSecret}` }, handshakeTimeout: MATRIX_LIMITS.actionMs });
    this.socket = socket;
    this.step = { type: "display", stepId: "qr-0", instructions: null, display: "nothing", data: null };
    let codes = 0;
    let first: () => void = () => undefined;
    const firstNews = new Promise<void>((resolve) => {
      first = resolve;
      setTimeout(resolve, MATRIX_LIMITS.actionMs).unref();
    });
    const current = () => generation === this.generation;
    const finish = (step: ConnectionLoginStep) => {
      if (!current()) return;
      this.reset();
      this.setStep(step);
      first();
    };
    this.socketTimer = setTimeout(() => finish({ type: "error", reason: "timed_out" }), MATRIX_LIMITS.qrSocketMs);
    this.socketTimer.unref();
    socket.on("message", (raw) => {
      if (!current()) return;
      let data: { code?: string; success?: boolean; username?: string; error?: string; errcode?: string };
      try {
        data = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (data.code) {
        this.setStep({ type: "display", stepId: `qr-${++codes}`, instructions: null, display: "qr", data: data.code });
        first();
      } else if (data.success) {
        const username = typeof data.username === "string" ? data.username : null;
        this.reset();
        void this.done(this.generation, username).finally(first);
      } else if (data.error) {
        finish({ type: "error", reason: typeof data.errcode === "string" && ERRCODE.test(data.errcode) ? data.errcode : "login_failed" });
      }
    });
    socket.on("unexpected-response", (_req, res) => finish({ type: "error", reason: String(res.statusCode ?? "refused") }));
    socket.on("error", () => finish({ type: "error", reason: "network" }));
    socket.on("close", () => {
      if (current() && this.step?.type === "display") finish({ type: "error", reason: "closed" });
    });
    return firstNews;
  }
}

/** Keys among the step's fields, required ones present, no line breaks, a select's value among its options. */
export function checkValues(fields: Array<{ id: string; required: boolean; options: string[] | null }>, values: Record<string, string>): void {
  const byId = new Map(fields.map((f) => [f.id, f]));
  for (const [key, value] of Object.entries(values)) {
    const field = byId.get(key);
    if (!field || /[\r\n]/.test(value)) throw new ChannelLoginError("LOGIN_VALUES_INVALID", key);
    if (field.options && !field.options.includes(value)) throw new ChannelLoginError("LOGIN_VALUES_INVALID", key);
  }
  for (const field of fields) {
    if (field.required && !values[field.id]) throw new ChannelLoginError("LOGIN_VALUES_INVALID", field.id);
  }
}
