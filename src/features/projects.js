import { ls } from "../util.js";
import { e2eToB64, e2eFromB64 } from "./encryption.js";

// Projects: invite-only groups that are end-to-end encrypted.
//   - Every member's device holds the same AES-256-GCM "project key" for the current epoch. The server only keeps a copy of it
//     wrapped separately for each member (ECIES on P-256), so it can't open any of them.
//   - A message is 'p1:<epoch>:<base64(iv + ciphertext)>', bound to its project and epoch.
//   - Whenever the member list changes (someone joins, leaves or is removed), a member's device starts a new epoch and wraps
//     it for everyone who is in now. Someone who joins never receives the older keys, so what was said before they joined
//     stays unreadable to them (the server also stops sending it).
const PROJ_PREFIX = "p1:";
const PROJ_LOCKED = "🔒 This message can't be decrypted on this device";
const PROJ_INFO = "acode-messages project-wrap1";
const PROJ_ECDH = { name: "ECDH", namedCurve: "P-256" };
const PROJ_ROTATE_MS = 20000;
const PROJ_SYNC_MS = 10000;

const projBytes = (...parts) => {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
};
const projAad = (gid, epoch) => new TextEncoder().encode(`${gid}:${epoch}`);

export class ProjectMethods {
	/* ---------- which chats are projects ---------- */

	// The project (group) a channel belongs to, or null for DMs and ordinary groups.
	projectOf(ch) {
		if (!ch || ch.kind === "dm" || ch.group_id == null) return null;
		const g = (this.state.home?.groups || []).find((x) => String(x.id) === String(ch.group_id));
		return g && g.kind === "project" ? g : null;
	}

	/* ---------- keys kept on this device ---------- */

	projStoreKey(gid) {
		return `am-pk:${this.me?.id}:${gid}`;
	}

	projHave(gid) {
		return ls.get(this.projStoreKey(gid), {});
	}

	projSave(gid, epoch, raw) {
		const k = this.projStoreKey(gid);
		const all = ls.get(k, {});
		all[epoch] = e2eToB64(raw);
		ls.set(k, all);
		if (!ls.get(k, {})[epoch]) throw new Error("couldn't save the project key on this device");
	}

	async projKey(gid, epoch) {
		try {
			const b = this.projHave(gid)[epoch];
			if (!b) return null;
			if (!this._pkc) this._pkc = {};
			const id = `${this.me?.id}:${gid}:${epoch}`;
			if (!this._pkc[id]) this._pkc[id] = await crypto.subtle.importKey("raw", e2eFromB64(b), "AES-GCM", false, ["encrypt", "decrypt"]);
			return this._pkc[id];
		} catch {
			return null;
		}
	}

	/* ---------- wrapping a key for a person ---------- */

	async projWrapKey(priv, pub, usage) {
		const s = crypto.subtle;
		const bits = await s.deriveBits({ name: "ECDH", public: pub }, priv, 256);
		const base = await s.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
		return s.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: new TextEncoder().encode(PROJ_INFO) }, base, { name: "AES-GCM", length: 256 }, false, [usage]);
	}

	// raw key -> base64(ephemeral public key + iv + ciphertext), readable only by the owner of pubB64.
	async projWrap(raw, pubB64) {
		const s = crypto.subtle;
		const eph = await s.generateKey(PROJ_ECDH, true, ["deriveBits"]);
		const pub = await s.importKey("raw", e2eFromB64(pubB64), PROJ_ECDH, false, []);
		const aes = await this.projWrapKey(eph.privateKey, pub, "encrypt");
		const iv = crypto.getRandomValues(new Uint8Array(12));
		const ct = new Uint8Array(await s.encrypt({ name: "AES-GCM", iv }, aes, raw));
		return e2eToB64(projBytes(new Uint8Array(await s.exportKey("raw", eph.publicKey)), iv, ct));
	}

	async projUnwrap(wrappedB64, priv) {
		const u = e2eFromB64(wrappedB64);
		if (u.length < 65 + 12 + 17) throw new Error("bad key");
		const pub = await crypto.subtle.importKey("raw", u.slice(0, 65), PROJ_ECDH, false, []);
		const aes = await this.projWrapKey(priv, pub, "decrypt");
		return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: u.slice(65, 77) }, aes, u.slice(77)));
	}

	// Downloads the keys the server holds for me and opens the ones this device doesn't have yet.
	async projSync(gid) {
		const r = await this.api(`groups?pkeys=${encodeURIComponent(gid)}`);
		const id = await this.e2eIdentity();
		const have = this.projHave(gid);
		for (const k of r.keys || []) {
			if (have[k.epoch]) continue;
			try {
				this.projSave(gid, k.epoch, await this.projUnwrap(k.wrapped, id.priv));
			} catch {}
		}
		if (!this._ps) this._ps = {};
		this._ps[gid] = { at: Date.now(), epoch: Number(r.epoch) || 0 };
		return r;
	}

	/* ---------- keeping keys up to date ---------- */

	// Runs on every home refresh.
	projectMaintain(groups) {
		if (!this.e2eSupported()) return;
		for (const g of groups || []) if (g.kind === "project") this.projectTend(g).catch(() => {});
	}

	async projectTend(g) {
		if (!this._pt) this._pt = {};
		const st = this._pt[g.id] || (this._pt[g.id] = { busy: false, at: 0 });
		if (st.busy) return;
		st.busy = true;
		try {
			// The server has a key for me that this device doesn't: download it.
			if (g.my_epoch != null && !this.projHave(g.id)[g.my_epoch]) await this.projSync(g.id);
			// The member list changed: start a new epoch for everyone who is in now. Only members holding the newest key can.
			if (g.rotate && g.my_epoch != null && g.my_epoch === g.epoch && this.projHave(g.id)[g.epoch] && Date.now() - st.at > PROJ_ROTATE_MS) {
				st.at = Date.now();
				await this.projRotate(g);
			}
		} finally {
			st.busy = false;
		}
	}

	async projRotate(g) {
		const r = await this.projSync(g.id);
		const cur = Number(r.epoch) || 0;
		const members = r.members || [];
		// Everyone needs a published key to be wrapped for; without one we wait.
		if (!cur || !members.length || members.some((m) => !m.public_key) || !this.projHave(g.id)[cur]) return;
		const raw = crypto.getRandomValues(new Uint8Array(32));
		const wraps = [];
		for (const m of members) wraps.push({ user_id: Number(m.id), wrapped: await this.projWrap(raw, m.public_key) });
		await this.api("groups", { method: "POST", body: JSON.stringify({ action: "project_rotate", group_id: g.id, epoch: cur + 1, wraps }) });
		this.projSave(g.id, cur + 1, raw);
		if (this._ps?.[g.id]) this._ps[g.id].at = 0;
		this.loadHome(true);
	}

	/* ---------- messages ---------- */

	async projectWire(ch, text) {
		const g = this.projectOf(ch);
		let st = this._ps?.[g.id];
		if (!st || Date.now() - st.at > PROJ_SYNC_MS) {
			await this.projSync(g.id);
			st = this._ps[g.id];
		}
		const key = st.epoch ? await this.projKey(g.id, st.epoch) : null;
		if (!key) throw new Error("you don't have the project key yet. A member needs to open Acode Messages to share it");
		const iv = crypto.getRandomValues(new Uint8Array(12));
		const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: projAad(g.id, st.epoch) }, key, new TextEncoder().encode(text)));
		return `${PROJ_PREFIX}${st.epoch}:${e2eToB64(projBytes(iv, ct))}`;
	}

	async projectRead(gid, content) {
		const m = /^p1:(\d+):([A-Za-z0-9+/]+={0,2})$/.exec(content);
		if (!m) return null;
		const epoch = Number(m[1]);
		let key = await this.projKey(gid, epoch);
		if (!key) {
			const st = this._ps?.[gid];
			if (!st || Date.now() - st.at > PROJ_SYNC_MS) {
				try {
					await this.projSync(gid);
				} catch {}
			}
			key = await this.projKey(gid, epoch);
		}
		if (!key) return null;
		try {
			const raw = e2eFromB64(m[2]);
			if (raw.length < 29) return null;
			return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12), additionalData: projAad(gid, epoch) }, key, raw.slice(12)));
		} catch {
			return null;
		}
	}

	// Decrypts a batch of messages from a project in place.
	async projectDecrypt(g, list) {
		for (const m of list) {
			if (typeof m?.content !== "string" || !m.content.startsWith(PROJ_PREFIX)) continue;
			const t = await this.projectRead(g.id, m.content);
			m.enc = true;
			if (t == null) {
				m.content = PROJ_LOCKED;
				m.locked = true;
			} else m.content = t;
		}
		return list;
	}

	/* ---------- creating and inviting ---------- */

	async projectCreate(name) {
		if (!this.e2eSupported()) throw new Error("this device can't do encryption");
		await this.e2ePublish();
		const id = await this.e2eIdentity();
		const raw = crypto.getRandomValues(new Uint8Array(32));
		const wrapped = await this.projWrap(raw, id.pub);
		const { group } = await this.api("groups", { method: "POST", body: JSON.stringify({ action: "create", kind: "project", name, wrapped }) });
		this.projSave(group.id, 1, raw);
		return group;
	}

	projectForm() {
		const el = this.el.bind(this);
		const $in = el("input", { class: "am-inp", placeholder: "Project name", maxlength: "40", autocapitalize: "off" });
		const who = this.state.user?.name;
		if (who) $in.value = `${who}'s project`.slice(0, 40);
		const $e = el("div", { class: "am-ferr" });
		const $go = el("button", { class: "am-go", text: "Create project" });
		const go = async () => {
			const v = $in.value.trim();
			if (!v) return;
			$go.disabled = true;
			$e.textContent = "";
			try {
				const g = await this.projectCreate(v);
				this.closeSheet();
				await this.refreshHome();
				this.setTab(g.id);
			} catch (e) {
				$e.textContent = e.message;
				$go.disabled = false;
			}
		};
		$go.onclick = go;
		$in.addEventListener("keydown", (e) => e.key === "Enter" && go());
		const note = (t) => el("div", { class: "am-sub", style: "margin:2px 16px", text: t });
		this.sheet(
			"Create a project",
			$in,
			el("div", { style: "height:6px" }),
			note("Invite-only. Nobody gets in without an invitation."),
			note("Every message is end-to-end encrypted. The server can't read them."),
			note("People you invite only see messages sent after they join."),
			note("Private by default. It never appears under Public groups."),
			$e,
			$go,
		);
		setTimeout(() => {
			$in.focus();
			$in.select();
		}, 250);
	}

	projectInvite(g) {
		g = this.fresh(g);
		const el = this.el.bind(this);
		const $in = el("input", { class: "am-inp", placeholder: "Search by username", autocapitalize: "off" });
		const hint = () => el("div", { class: "am-note", text: "Search for someone to invite. They need the latest Acode Messages." });
		const $res = el("div", {}, hint());
		let timer;
		let seq = 0;
		$in.addEventListener("input", () => {
			clearTimeout(timer);
			const q = $in.value.trim();
			const mine = ++seq;
			if (!q) return this.put($res, hint());
			timer = setTimeout(async () => {
				try {
					const { members } = await this.api(`members?q=${encodeURIComponent(q)}`);
					if (mine !== seq) return;
					this.put($res, ...(members.length ? members.map((u) => this.projectInviteRow(g, u)) : [el("div", { class: "am-note", text: "No one found." })]));
				} catch (e) {
					if (mine === seq) this.put($res, el("div", { class: "am-note", text: `Search failed (${e.message})` }));
				}
			}, 300);
		});
		this.sheet(
			"Invite to project",
			el("div", { class: "am-sub", style: "margin:0 14px 8px", text: "They get an invitation and only join once they accept. Messages from before they join stay hidden from them." }),
			$in,
			$res,
			this.item("close", "Back", () => this.groupMenu(g)),
		);
		setTimeout(() => $in.focus(), 250);
	}

	projectInviteRow(g, u) {
		const el = this.el.bind(this);
		const $btn = el("button", { class: "am-pillb pri", text: "Invite" });
		const $sub = el("small", { text: u.online ? "Online" : "Offline" });
		$btn.onclick = async (e) => {
			e.stopPropagation();
			$btn.disabled = true;
			try {
				await this.api("groups", { method: "POST", body: JSON.stringify({ action: "project_invite", group_id: g.id, user_id: Number(u.id) }) });
				$btn.textContent = "Invited ✓";
				$sub.textContent = "Invitation sent";
			} catch (err) {
				$btn.disabled = false;
				$sub.textContent = err.message;
			}
		};
		return el("div", { class: "am-dm" }, this.avw(u, 42, !!u.online), el("div", { class: "bd" }, el("b", {}, u.name, ...this.badges(u)), $sub), $btn);
	}

	// One invitation in the notifications list.
	projectInviteCard(i, redraw) {
		const el = this.el.bind(this);
		const $yes = el("button", { class: "am-pillb ok", text: "Join" });
		const $no = el("button", { class: "am-pillb", text: "Decline" });
		const $msg = el("small", { text: `Project · invited by ${i.by_name || "someone"}${i.at ? ` · ${this.ago(i.at)}` : ""}` });
		const act = async (action) => {
			$yes.disabled = $no.disabled = true;
			try {
				const r = await this.api("groups", { method: "POST", body: JSON.stringify({ action, group_id: i.group_id }) });
				const h = this.state.home;
				h.project_invites = (h.project_invites || []).filter((x) => String(x.group_id) !== String(i.group_id));
				this.paintMe();
				if (action === "project_accept") {
					this.closeSheet();
					await this.refreshHome();
					if (r.group) this.setTab(r.group.id);
				} else redraw();
			} catch (e) {
				$yes.disabled = $no.disabled = false;
				$msg.textContent = e.message;
			}
		};
		$yes.onclick = () => act("project_accept");
		$no.onclick = () => act("project_decline");
		return el("div", { class: "am-rq" }, this.avw({ name: i.by_name, avatar_url: i.by_avatar }, 46), el("div", { class: "bd" }, el("b", { text: i.name }), $msg, el("div", { class: "acts" }, $yes, $no)));
	}
}
