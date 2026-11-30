import { TOKEN_MS } from "../constants.js";
import { ls, normUser } from "../util.js";
import { jwtUid } from "./accounts.js";

export class NetworkMethods {
	/* ---------- network ---------- */

	get authBase() {
		return this.config?.API_BASE || "https://acode.app/api";
	}

	// Same call Acode itself makes; retry with cookies if the plain one is refused.
	async authFetch(path) {
		let res;
		try {
			res = await fetch(`${this.authBase}/${path}`);
		} catch (e) {
			this.loginError = e.message || "network error";
		}
		if (!res || !res.ok) {
			try {
				res = await fetch(`${this.authBase}/${path}`, { credentials: "include" });
			} catch (e) {
				this.loginError = e.message || "network error";
				return null;
			}
		}
		if (!res.ok) this.loginError = `HTTP ${res.status}`;
		return res.ok ? res : null;
	}

	// Your custom name / picture (set in Edit profile) win over what the Acode account says.
	withMine(u) {
		const m = ls.get("am-me");
		if (!u || !m || String(m.uid) !== String(u.id)) return u;
		const out = { ...u };
		if (m.name) out.name = m.name;
		if (m.avatar_url) out.avatar_url = m.avatar_url;
		return out;
	}

	cachedUser() {
		const u = ls.get("cached-logged-in-user");
		const acode = u && u.id ? this.accRemember(normUser(u)) : null; // Acode's own account is always kept in the saved list
		// Acting as another saved account: that one is who you are in the chat.
		const act = this.accActive();
		if (act) return this.withMine(this.accUser(act.id)) || acode;
		return acode ? this.withMine(acode) : null;
	}

	async getUser() {
		this.loginError = "";
		if (this.accActive()) return this.cachedUser();
		try {
			const res = await this.authFetch("login");
			if (!res) return this.cachedUser();
			const u = await res.json();
			if (!u || !u.id) {
				this.loginError = "not logged in";
				return this.cachedUser();
			}
			return this.accRemember(normUser(u));
		} catch (e) {
			this.loginError = e.message;
			return this.cachedUser();
		}
	}

	// One shared token request, so ten parallel calls don't make ten logins.
	getToken() {
		const age = Date.now() - this.tokenAt;
		const fresh = !!this.token && age < TOKEN_MS;
		// Past 60% of its life, renew it quietly so a send never has to wait for a new login.
		if (fresh && age > TOKEN_MS * 0.6) this.renewToken().catch(() => {});
		return fresh ? Promise.resolve(this.token) : this.renewToken();
	}

	renewToken() {
		if (!this.tokenP) {
			// accGen goes up every time the chat is switched to another account (see accReset). A request that was
			// started for the old account must not hand its token to the new one when it finally comes back.
			const gen = this.accGen || 0;
			const run = (async () => {
				let t = null;
				const act = this.accActive();
				if (act?.local) {
					// Acting as another saved account on a server that doesn't use chat tokens: nothing to fetch,
					// the chat identifies you by the account details instead (see headers()).
					t = null;
				} else if (act) {
					// Acting as another saved account: its session gets a fresh token from our server.
					const r = await this.accExchange(act.id);
					t = r.token || null;
					if (!t && (r.status === 401 || r.status === 404) && gen === (this.accGen || 0)) this.accLost(act.id);
				} else {
					let answered = false;
					try {
						const r = await this.authFetch("chat-token");
						if (r) {
							answered = true;
							t = (await r.json()).token || null;
						} else if (/^HTTP \d/.test(this.loginError || "")) answered = true; // Acode answered, with an error
					} catch {}
					// Only a real answer counts: being offline for a moment must not look like "no tokens".
					if (answered) ls.set("am-tokenless", !t);
					if (t) this.accLink(t); // first time for this account on this device: remember it for instant switching
				}
				// The chat was switched to another account while this was on its way: the answer belongs to the old one.
				if (gen !== (this.accGen || 0)) return null;
				if (t) {
					this.token = t;
					this.tokenAt = Date.now();
					ls.set("am-token", { t, at: Date.now(), uid: jwtUid(t) });
				} else if (!this.token || Date.now() - this.tokenAt >= TOKEN_MS) {
					// Nothing usable left: try again in 30s rather than 5 minutes.
					this.token = null;
					this.tokenAt = Date.now() - TOKEN_MS + 30000;
				}
				return this.token;
			})();
			const p = run.finally(() => {
				// Only clear our own request, never a newer one started after a switch.
				if (this.tokenP === p) this.tokenP = null;
			});
			this.tokenP = p;
		}
		return this.tokenP;
	}

	async headers() {
		const h = { "Content-Type": "application/json" };
		const u = this.state.user;
		const token = await this.getToken();
		if (token) h.Authorization = `Bearer ${token}`;
		else if (u) {
			// Unsigned dev mode, only honoured if the server allows it.
			h["x-acode-user"] = encodeURIComponent(
				JSON.stringify({ id: u.id, name: u.name, avatar_url: u.avatar_url, verified: !!u.verified, acode_pro: !!u.acode_pro, is_admin: !!u.is_admin }),
			);
		}
		return h;
	}

	async api(path, options = {}, retried = false) {
		const ctl = typeof AbortController === "function" ? new AbortController() : null;
		const timer = ctl && setTimeout(() => ctl.abort(), 20000);
		let res;
		try {
			res = await fetch(`${this.base}/api/${path}`, { ...options, headers: await this.headers(), signal: ctl?.signal });
		} catch (e) {
			throw new Error(e?.name === "AbortError" ? "timed out" : e?.message || "network error");
		} finally {
			clearTimeout(timer);
		}
		if (res.status === 401 && !retried) {
			this.token = null;
			this.tokenAt = 0;
			return this.api(path, options, true);
		}
		if (!res.ok) {
			let msg = `HTTP ${res.status}`;
			try {
				msg = (await res.json()).error || msg;
			} catch {}
			throw new Error(msg);
		}
		return res.json();
	}
}
