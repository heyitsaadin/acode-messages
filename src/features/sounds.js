// Chat sounds, made with WebAudio so there is no sound file to package or download.
// Two styles for each of the two sounds (send, receive):
//   "soft"    (default) one smooth, quiet note going up when you send, two gentle notes when something arrives
//   "classic" the original rising "pop" and two-note "ding"
// The style for each sound, the volume and the on/off switches live in Settings → Sounds.
const SOUND_STYLES = {
	soft: { name: "Soft", sub: "New · smooth and minimal" },
	classic: { name: "Classic", sub: "The original sound" },
};

export class SoundMethods {
	/* ---------- sounds ---------- */

	sendSoundOn() {
		return this.settings.sendSound !== false;
	}

	receiveSoundOn() {
		return this.settings.receiveSound !== false;
	}

	soundStyles() {
		return SOUND_STYLES;
	}

	// "soft" unless the person picked "classic" for this sound (kind is "send" or "receive").
	soundStyle(kind) {
		const v = this.settings[kind === "send" ? "sendSoundStyle" : "receiveSoundStyle"];
		return v === "classic" ? "classic" : "soft";
	}

	// 0.1 – 2, where 1 is the default.
	soundVol() {
		const v = Number(this.settings.soundVolume);
		return Number.isFinite(v) && v > 0 ? Math.min(2, Math.max(0.1, v)) : 1;
	}

	// Browsers only let audio start after a tap. Call this from a tap (the send tap, or any tap in the
	// chat) so the sound can play later, when the server confirms or a message arrives.
	// force: a preview in Settings still needs the audio even when both sounds are switched off.
	primeSound(force) {
		if (!force && !this.sendSoundOn() && !this.receiveSoundOn()) return;
		try {
			const AC = window.AudioContext || window.webkitAudioContext;
			if (!AC) return;
			if (!this.sfxCtx) this.sfxCtx = new AC();
			if (this.sfxCtx.state === "suspended") this.sfxCtx.resume();
		} catch {}
	}

	// One sine note with a quick fade in and out (the classic sounds). Cleans itself up.
	tone(ctx, from, to, start, dur, vol) {
		const gain = ctx.createGain();
		gain.connect(ctx.destination);
		gain.gain.setValueAtTime(0.0001, start);
		gain.gain.exponentialRampToValueAtTime(vol, start + 0.012);
		gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
		const osc = ctx.createOscillator();
		osc.type = "sine";
		osc.frequency.setValueAtTime(from, start);
		if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, start + dur * 0.45);
		osc.connect(gain);
		osc.start(start);
		osc.stop(start + dur + 0.01);
	}

	// One soft note: a sine plus a faint octave, run through a gentle low-pass, with a slow fade in
	// (no click) and a long smooth fade out. to = a pitch to glide to; fall = how fast it dies away (seconds).
	soft(ctx, freq, start, vol, o = {}) {
		const { to = freq, glide = 0.1, rise = 0.022, fall = 0.085, len = 0.55, harm = 0.16, cut = 2400 } = o;
		const lp = ctx.createBiquadFilter();
		lp.type = "lowpass";
		lp.frequency.value = cut;
		lp.Q.value = 0.3;
		const out = ctx.createGain();
		out.gain.setValueAtTime(0, start);
		out.gain.linearRampToValueAtTime(vol, start + rise);
		out.gain.setTargetAtTime(0, start + rise, fall);
		lp.connect(out);
		out.connect(ctx.destination);
		for (const [mul, level] of [[1, 1], [2, harm]]) {
			const g = ctx.createGain();
			g.gain.value = level;
			const osc = ctx.createOscillator();
			osc.type = "sine";
			osc.frequency.setValueAtTime(freq * mul, start);
			if (to !== freq) osc.frequency.setTargetAtTime(to * mul, start, glide / 3);
			osc.connect(g);
			g.connect(lp);
			osc.start(start);
			osc.stop(start + len);
		}
	}

	// Plays one sound in one style right now, whatever the switches say. Used for the real sounds and the previews.
	sfx(kind, style) {
		const ctx = this.sfxCtx;
		if (!ctx) return;
		const t = ctx.currentTime;
		const v = this.soundVol();
		if (kind === "send") {
			if (style === "classic") this.tone(ctx, 620, 930, t, 0.16, 0.14 * v);
			else this.soft(ctx, 523.25, t, 0.12 * v, { to: 659.25, glide: 0.09, fall: 0.075, len: 0.5 }); // C5 sliding up to E5
		} else if (style === "classic") {
			this.tone(ctx, 988, 988, t, 0.11, 0.1 * v);
			this.tone(ctx, 740, 740, t + 0.085, 0.16, 0.1 * v);
		} else {
			this.soft(ctx, 659.25, t, 0.085 * v, { fall: 0.11, len: 0.7 }); // E5 …
			this.soft(ctx, 880, t + 0.11, 0.075 * v, { fall: 0.15, len: 0.9 }); // … then A5, a little quieter and longer
		}
	}

	// Settings preview: plays that style even if the sound is switched off, and waits for the audio to wake up.
	previewSound(kind, style) {
		try {
			this.primeSound(true);
			const ctx = this.sfxCtx;
			if (!ctx) return;
			if (ctx.state === "running") this.sfx(kind, style);
			else ctx.resume?.().then(() => this.sfx(kind, style)).catch(() => {});
		} catch {}
	}

	playSendSound() {
		if (!this.sendSoundOn()) return;
		try {
			this.primeSound();
			this.sfx("send", this.soundStyle("send"));
		} catch {}
	}

	playReceiveSound() {
		if (!this.receiveSoundOn()) return;
		const now = Date.now();
		if (now - (this.rxAt || 0) < 400) return; // a burst of messages is one ding, not a rattle
		this.rxAt = now;
		try {
			this.primeSound();
			const ctx = this.sfxCtx;
			if (!ctx || ctx.state !== "running") return; // nobody has tapped yet, so the browser would block it anyway
			this.sfx("receive", this.soundStyle("receive"));
		} catch {}
	}
}
