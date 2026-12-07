// Round controller. Sends bets to the backend, then animates the returned round record
// event by event. It never computes a pay or alters an outcome.
import gsap from 'gsap';
import type { Backend } from './api';
import { audio } from './audio';
import { GridView } from './grid';
import { formatMoney, toMinor } from './money';
import { buildTimeline, type Ev } from './timeline';
import type { Cluster, GameConfig, Grid, PlayResult } from './types';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const wait = (s: number) => new Promise<void>(r => gsap.delayedCall(s, r));
const ZERO: Grid = Array.from({ length: 6 }, () => Array(6).fill(0));
// Display-only board shown before the first spin. Never paid; holds no cluster and no scatter.
const IDLE: Grid = [[7, 0, 4, 5, 7, 3], [4, 2, 4, 6, 6, 2], [1, 5, 0, 0, 1, 5], [7, 2, 3, 6, 7, 2], [4, 5, 5, 5, 4, 5], [7, 0, 7, 1, 1, 0]];
export const PACE = { evalHold: 0.42, perCluster: 0.5, afterMarks: 0.22, afterSlide: 0.1, endOfSpin: 0.3, betweenFreeSpins: 0.35, tierMs: 4100, tierFree: 3200, chainHold: 1.0 };

export class Game {
  private grid = new GridView();
  private cfg!: GameConfig;
  private balance = 0;
  private betIndex = 0;
  private busy = false;
  private fight = false;
  /** Title Fight speed, chosen with the spin button while the bonus plays; kept for later bonuses. */
  private bonusTurbo = false;
  private auto = 0;
  private fast = false;
  private lastStart = 0;
  private sessionStart = Date.now();
  private net = 0;
  private dismiss: (() => void) | null = null;
  private stage = $('stage');
  private gore = 1;
  private sym(i: number) { return `./assets/symbols/${this.gore === 0 ? 'worn' : 'blood'}/${this.cfg.theme.symbols[i].asset}`; }

  constructor(private backend: Backend) {}

  private get bet() { return this.cfg.market.bet_ladder_minor[this.betIndex]; }
  private money(minor: number) { return formatMoney(minor, this.cfg.market.currency); }
  private fromH(h: number) { return this.money(toMinor(h, this.bet)); }

  async init() {
    this.cfg = await this.backend.config();
    await audio.load();
    audio.music('base');
    this.balance = await this.backend.start();
    const m = this.cfg.market;
    this.betIndex = Math.max(0, m.bet_ladder_minor.indexOf(m.default_bet_minor));
    await document.fonts.ready.catch(() => {});
    await this.grid.init($('grid'), ['worn', 'blood'].map(set => this.cfg.theme.symbols.map(s => `./assets/symbols/${set}/${s.asset}`)));
    const q = new URLSearchParams(location.search).get('gore');
    this.setGore(q !== null && /^[012]$/.test(q) ? Number(q) : m.gore ?? 1);
    this.grid.onReelStop = (_c, scatter) => audio.play(scatter ? 'belt_land' : 'reel_stop');
    this.grid.onAnticipation = () => audio.play('anticipation');
    this.grid.setGrid(IDLE);
    $('buySign').hidden = !this.cfg.buys;
    $('btnAuto').hidden = !m.autoplay;
    $('notice').textContent = this.backend.demo ? 'Demo mode · Play money' : 'Play money';
    this.bind();
    this.refresh();
    this.strip(m.turbo ? 'Hold space for turbo spin' : 'Place your bet', '');
    if (m.show_session_time || m.show_net_position) setInterval(() => this.extras(), 1000);
    this.extras();
    this.waitForTap();
  }

  /** The loading screen stays up until the player taps: that tap is what lets the browser play the base song. */
  private waitForTap() {
    const el = $('loading');
    const ready = () => { el.classList.add('ready'); $('loadingText').textContent = 'Press anywhere to play'; };
    if (this.cfg.market.host) this.revealHost().then(ready); else ready();
    const go = (ev: Event) => {
      ev.preventDefault();
      el.removeEventListener('pointerdown', go); window.removeEventListener('keydown', go);
      el.classList.remove('ready');
      void this.welcome(el);
    };
    el.addEventListener('pointerdown', go); window.addEventListener('keydown', go);
  }

  /** Dana's welcome line plays on the first tap, and the bell rings on his "Let's go". Another tap skips ahead. */
  private async welcome(el: HTMLElement) {
    if (this.cfg.market.host) {
      audio.unlock();
      const d = await audio.say('welcome', { force: true });
      if (d) {
        gsap.to($('loadingText'), { opacity: 0, duration: 0.2 });
        await new Promise<void>(res => {
          const done = () => { clearTimeout(t); el.removeEventListener('pointerdown', done); window.removeEventListener('keydown', done); res(); };
          const t = window.setTimeout(done, Math.max(0, d - 0.75) * 1000);
          el.addEventListener('pointerdown', done); window.addEventListener('keydown', done);
        });
      }
    }
    this.roundBell(el);
  }

  /** One of Dana's lines, when the market shows the host. */
  private say(name: string, delay = 0.35, force = false) { if (this.cfg.market.host) void audio.say(name, { delay, force }); }

  /** Loading to host: Dana rises up behind the logo, the logo shrinks and lands on his podium as its sign. */
  private async revealHost() {
    const art = $('loadArt'), logo = $('loadingLogo'), host = $('loadingHost') as HTMLImageElement;
    try { await host.decode(); } catch { /* show it anyway */ }
    $('loadingText').textContent = '';
    art.classList.add('host'); host.hidden = false;
    const W = art.offsetWidth;
    gsap.set(logo, { yPercent: -50 });
    const tl = gsap.timeline();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      tl.fromTo(host, { opacity: 0 }, { opacity: 1, duration: 0.4 }).to(logo, { opacity: 0, duration: 0.4 }, 0);
    } else {
      // The podium sign sits 0.497 art-widths below the art's centre and is 0.805 of the logo's size.
      tl.to(logo, { scale: 1.08, duration: 0.22, ease: 'power2.out' })
        .fromTo(host, { opacity: 0, y: W * 0.18 }, { opacity: 1, y: 0, duration: 0.7, ease: 'power3.out' }, 0.2)
        .to(logo, { y: W * 0.497, scale: 0.805, duration: 0.62, ease: 'power3.inOut' }, 0.3)
        .to(logo, { opacity: 0, duration: 0.14 }, 0.9)
        .fromTo(host, { filter: 'brightness(1.7)' }, { filter: 'brightness(1)', duration: 0.45, ease: 'power2.out', immediateRender: false }, 0.9)
        .fromTo(art, { y: 0 }, { keyframes: [{ y: 6 }, { y: -3 }, { y: 0 }], duration: 0.22 }, 0.9);
    }
    await tl;
  }

  /** Opening bell: the bell rings, a Round 1 card slams in over the logo, then the slot opens. */
  private roundBell(el: HTMLElement) {
    audio.unlock();
    audio.play('bell_intro');
    const card = $('roundCard'), logo = $('loadArt');
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    gsap.set(card, { xPercent: -50, yPercent: -50 });
    const tl = gsap.timeline({ onComplete: () => { el.hidden = true; } });
    tl.to($('loadingText'), { opacity: 0, duration: 0.15 }, 0);
    if (calm) {
      tl.to(card, { opacity: 1, duration: 0.3 }, 0.1).to(logo, { opacity: 0.35, duration: 0.3 }, 0.1);
    } else {
      tl.fromTo(logo, { x: -10 }, { x: 0, duration: 0.5, ease: 'elastic.out(1.2, 0.25)' }, 0)
        .fromTo(card, { opacity: 0, scale: 2.6, rotation: -16 }, { opacity: 1, scale: 1, rotation: -5, duration: 0.32, ease: 'power4.in' }, 0.12)
        .to(logo, { opacity: 0.35, scale: 0.94, duration: 0.3 }, 0.2)
        .fromTo(el, { x: 0, y: 0 }, { keyframes: [{ x: -9, y: 4 }, { x: 7, y: -3 }, { x: -4, y: 2 }, { x: 0, y: 0 }], duration: 0.28 }, 0.44);
    }
    tl.to(el, { opacity: 0, duration: 0.45, ease: 'power1.in' }, 1.75);
  }

  private bind() {
    $('btnSpin').addEventListener('click', () => (this.busy ? (this.fight ? this.toggleBonusSpeed() : this.speedUp()) : this.spin()));
    $('btnMinus').addEventListener('click', () => this.changeBet(-1));
    $('btnPlus').addEventListener('click', () => this.changeBet(1));
    $('buySign').addEventListener('click', () => this.openBuy());
    $('btnInfo').addEventListener('click', () => { audio.play('ui_click'); this.openRules(); });
    $('btnRules').addEventListener('click', () => { audio.play('ui_click'); this.openRules(); });
    $('btnAuto').addEventListener('click', () => this.toggleAuto());
    $('btnSound').addEventListener('click', () => {
      audio.setEnabled(!audio.enabled);
      $('btnSound').setAttribute('aria-pressed', String(audio.enabled));
      $('btnSound').setAttribute('aria-label', audio.enabled ? 'Sound on' : 'Sound off');
    });
    $('overlay').addEventListener('click', ev => { if (!(ev.target as HTMLElement).closest('button')) this.dismiss?.(); });
    window.addEventListener('keydown', ev => {
      if (!$('modal').hidden) { if (ev.key === 'Escape') this.closeModal(); return; }
      if (!$('loading').hidden) return;
      if (ev.code !== 'Space' || (ev.target as HTMLElement).tagName === 'BUTTON') return;
      ev.preventDefault();
      if (this.dismiss) this.dismiss(); else if (this.busy) this.speedUp(); else if ($('overlay').hidden) this.spin();
    });
    window.addEventListener('keyup', ev => { if (ev.code === 'Space') this.fast = false; });
  }

  // ---------- display helpers ----------
  private refresh() {
    $('credit').textContent = this.money(this.balance);
    $('bet').textContent = this.money(this.bet);
    if (this.cfg.buys) $('buyPrice').textContent = this.money(this.cfg.buys.standard.price * this.bet);
    this.buyRefresh?.();
    const idle = !this.busy;
    const ladder = this.cfg.market.bet_ladder_minor;
    ($('btnMinus') as HTMLButtonElement).disabled = !idle || this.betIndex === 0;
    ($('btnPlus') as HTMLButtonElement).disabled = !idle || this.betIndex === ladder.length - 1;
    ($('buySign') as HTMLButtonElement).disabled = !idle;
    const speedMode = this.busy && this.fight && this.cfg.market.turbo;
    $('btnSpin').classList.toggle('busy', this.busy);
    $('btnSpin').classList.toggle('speedmode', speedMode);
    $('btnSpin').classList.toggle('turbo', speedMode && this.bonusTurbo);
    $('speedLbl').textContent = this.bonusTurbo ? 'Turbo' : 'Normal';
    $('btnSpin').setAttribute('aria-label', speedMode
      ? (this.bonusTurbo ? 'Turbo spins on. Switch to normal speed' : 'Normal speed. Switch to turbo spins')
      : this.busy ? 'Speed up' : 'Spin');
    if (speedMode) $('btnSpin').setAttribute('aria-pressed', String(this.bonusTurbo)); else $('btnSpin').removeAttribute('aria-pressed');
    ($('btnSpin') as HTMLButtonElement).disabled = this.busy && !this.cfg.market.turbo;
    $('btnAuto').classList.toggle('on', this.auto > 0);
    $('btnAuto').textContent = this.auto > 0 ? `Stop (${this.auto})` : 'Autoplay';
  }
  private extras() {
    const m = this.cfg.market, lines: string[] = [];
    if (m.show_net_position) lines.push(`Net ${this.money(this.net)}`);
    if (m.show_session_time) { const s = Math.floor((Date.now() - this.sessionStart) / 1000); lines.push(`Time ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`); }
    $('extra').innerHTML = lines.map(l => `<span>${l}</span>`).join('');
  }
  private strip(line1: string, line2: string) { $('strip1').innerHTML = line1; $('strip2').innerHTML = line2; }
  private showWin(h: number) { $('strip1').innerHTML = `<b>Win</b> ${this.fromH(h)}`; }
  private belts(n: number, bump = true) {
    $('beltCount').textContent = `${Math.min(n, 9)}/3`;
    const el = document.querySelector('.belt')!;
    el.classList.toggle('lit', n >= 3);
    if (bump && n > 0) { el.classList.remove('bump'); void (el as HTMLElement).offsetWidth; el.classList.add('bump'); audio.play('belt_count'); }
  }
  private toast(text: string, hold = 0.9) {
    const t = $('toast'); t.textContent = text;
    return gsap.timeline().fromTo(t, { opacity: 0, scale: 0.6 }, { opacity: 1, scale: 1, duration: 0.22, ease: 'back.out(2)' }).to(t, { opacity: 0, duration: 0.25 }, `+=${hold}`);
  }
  /** Violence level is presentation only; a market preset sets it. */
  private setGore(level: number) {
    this.gore = level; this.grid.setGore(level);
    this.stage.classList.remove('gore0', 'gore1', 'gore2'); this.stage.classList.add(`gore${level}`);
  }
  private flash() { gsap.fromTo($('flash'), { opacity: 0.55 }, { opacity: 0, duration: 0.3, ease: 'power2.out' }); }
  private changeBet(d: number) {
    if (this.busy) return;
    this.betIndex = Math.min(this.cfg.market.bet_ladder_minor.length - 1, Math.max(0, this.betIndex + d));
    audio.play('bet_step'); this.refresh();
  }
  private speedUp() { if (this.cfg.market.turbo) { this.fast = true; this.applySpeed(); } }
  /** Animation speed: 3x while Space is held or speed-up was pressed, or through a Title Fight set to turbo. */
  private applySpeed() {
    const quick = this.cfg.market.turbo && (this.fast || (this.fight && this.bonusTurbo));
    gsap.globalTimeline.timeScale(quick ? 3 : 1);
  }
  private toggleBonusSpeed() {
    if (!this.cfg.market.turbo) return;
    this.bonusTurbo = !this.bonusTurbo;
    audio.play('ui_click');
    this.applySpeed(); this.refresh();
    const b = $('btnSpin'); b.classList.remove('switched'); void b.offsetWidth; b.classList.add('switched');
  }
  private setBusy(b: boolean) { this.busy = b; if (!b) this.fast = false; this.applySpeed(); this.refresh(); }

  /** Dana White art for a panel, when the market shows the host. */
  private host(name: string, inner = '') {
    return this.cfg.market.host ? `<div class="ov-host ${name}"><img src="./assets/host/${name}.webp" alt="Dana White">${inner}</div>` : '';
  }
  private cheque(inner: string) { return this.host('cheque', inner); }
  /** Shrinks a cheque amount so long numbers stay inside the cheque. */
  private fitAmount(el: HTMLElement, text: string) { el.style.fontSize = `${Math.min(50, Math.floor(520 / Math.max(text.length, 1)))}px`; }
  /** Shows a panel over the stage; resolves on click/Space, or after autoMs when given. */
  private panel(html: string, opts: { red?: boolean; autoMs?: number } = {}): Promise<void> {
    const ov = $('overlay');
    ov.className = `overlay${opts.red ? ' red' : ''}`; ov.innerHTML = html; ov.hidden = false;
    gsap.fromTo(ov, { opacity: 0 }, { opacity: 1, duration: 0.2 });
    const host = ov.querySelector('.ov-host');
    if (host) { ov.classList.add('with-host'); gsap.fromTo(host, { x: -140, opacity: 0 }, { x: 0, opacity: 1, duration: 0.4, ease: 'back.out(1.4)' }); }
    return new Promise(res => {
      let timer = 0;
      const done = () => { if (!this.dismiss) return; this.dismiss = null; clearTimeout(timer); ov.hidden = true; ov.innerHTML = ''; res(); };
      this.dismiss = done;
      const auto = opts.autoMs ?? (this.auto > 0 ? 2200 : 0);
      if (auto) timer = window.setTimeout(done, auto);
    });
  }

  // ---------- bets ----------
  private async cycleGuard() {
    const gap = this.cfg.market.min_cycle_ms - (performance.now() - this.lastStart);
    if (this.lastStart && gap > 0) await new Promise(r => setTimeout(r, gap));
    this.lastStart = performance.now();
  }

  async spin() {
    if (this.buyRefresh) this.dismiss?.(); // spinning from the buy contract walks away from it
    if (this.busy || !$('overlay').hidden) return;
    if (this.balance < this.bet) { this.strip('Not enough credit', ''); audio.play('no_credit'); this.auto = 0; this.refresh(); return; }
    this.setBusy(true);
    try {
      await this.cycleGuard();
      this.balance -= this.bet; this.refresh();
      this.strip('Fight!', ''); audio.play('spin');
      const res = await this.backend.spin(this.bet);
      await this.play(res);
    } catch (e) { this.fail(e); }
    this.setBusy(false);
    if (this.auto > 0) { this.auto--; this.refresh(); if (this.auto > 0) setTimeout(() => this.spin(), 250); }
  }

  private fail(e: unknown) {
    console.error(e);
    this.auto = 0;
    this.strip('Something went wrong', String((e as Error)?.message ?? e).slice(0, 60));
    audio.play('no_credit');
  }

  private toggleAuto() {
    if (this.auto > 0) { this.auto = 0; this.refresh(); return; }
    this.auto = 25; this.refresh();
    if (!this.busy) this.spin();
  }

  /** Set while the buy contract is open: re-reads the bet so the prices follow + and -. */
  private buyRefresh: (() => void) | null = null;

  private openBuy() {
    if (this.busy || !this.cfg.buys) return;
    const b = this.cfg.buys;
    const kinds = ['standard', 'super'] as const;
    const price = (k: 'standard' | 'super') => this.money(b[k].price * this.bet);
    const ov = $('overlay');
    ov.className = 'overlay';
    ov.innerHTML = `<div class="contract"><img src="./assets/ui/contract_large.webp" alt=""><div class="contract-in">
      <div class="opts">
        <div class="opt"><span class="k">${b.standard.name}</span><span class="d p" data-price="standard"></span><p>Straight to the Title Fight. The canvas starts clean.</p><button class="btn" data-kind="standard"></button></div>
        <div class="opt"><span class="k">${b.super.name}</span><span class="d p" data-price="super"></span><p>Every cell starts with x5, x10 or x15 Damage.</p><button class="btn red" data-kind="super"></button></div>
      </div>
      <button class="btn ghost" data-kind="cancel">Walk away</button></div></div>`;
    ov.hidden = false; audio.play('buy_open');
    let armed = '';
    const btn = (k: string) => ov.querySelector<HTMLButtonElement>(`button[data-kind="${k}"]`)!;
    const render = () => {
      armed = '';
      for (const k of kinds) {
        ov.querySelector(`[data-price="${k}"]`)!.textContent = price(k);
        const el = btn(k), short = this.balance < b[k].price * this.bet;
        el.classList.remove('confirm'); el.disabled = short;
        el.textContent = short ? 'Not enough credit' : `Buy ${b[k].name} Spins`;
      }
    };
    render();
    this.buyRefresh = render;
    const close = () => { ov.hidden = true; ov.innerHTML = ''; this.dismiss = null; this.buyRefresh = null; };
    this.dismiss = close;
    ov.querySelectorAll<HTMLButtonElement>('button').forEach(el => el.addEventListener('click', () => {
      const kind = el.dataset.kind!;
      audio.play('ui_click');
      if (kind === 'cancel') return close();
      const k = kind as 'standard' | 'super';
      if (this.balance < b[k].price * this.bet) return render();
      if (armed !== kind) { // second tap confirms
        render(); armed = kind;
        el.classList.add('confirm'); el.textContent = `Confirm ${price(k)}`;
        return;
      }
      audio.play('buy_sign'); close(); this.buy(k);
    }));
  }

  private async buy(kind: 'standard' | 'super') {
    this.setBusy(true);
    try {
      await this.cycleGuard();
      const cost = this.cfg.buys![kind].price * this.bet;
      this.balance -= cost; this.refresh();
      this.strip('Fight booked', ''); this.belts(0, false);
      const res = await this.backend.buy(this.bet, kind);
      await this.play(res);
    } catch (e) { this.fail(e); }
    this.setBusy(false);
  }

  // ---------- playing a round record ----------
  private async play(res: PlayResult) {
    const bet = res.bet_minor;
    let spinsLeft = 0;
    for (const ev of buildTimeline(res.round)) {
      this.applySpeed();
      switch (ev.t) {
        case 'spin_start':
          this.grid.showMarks(ev.marks);
          if (ev.kind === 'free') { spinsLeft--; this.setSpinsLeft(spinsLeft); this.belts(0, false); audio.play('spin'); }
          else this.belts(0, false);
          break;
        case 'land':
          await this.grid.spinTo(ev.grid);
          if (ev.scatters) this.belts(ev.scatters);
          break;
        case 'eval':
          await this.evaluate(ev);
          break;
        case 'slide':
          this.hidePopup();
          audio.play('takedown', { intensity: ev.hit });
          await this.grid.slide(ev.reels, ev.entered, ev.grid);
          this.grid.shake(this.stage, Math.min(2.2, 0.8 + ev.hit * 0.25)); if (ev.hit >= 3) this.flash();
          if (ev.newScatters) this.belts(ev.scatters);
          await wait(PACE.afterSlide);
          break;
        case 'spin_end':
          if (ev.kind !== 'free' && ev.spinWin > 0) await wait(PACE.chainHold); // let the finished chain sit on screen
          this.grid.clearHighlight(); this.hidePopup();
          $('strip2').innerHTML = this.fight ? `Spins left ${Math.max(ev.spinsLeft ?? 0, 0)}` : '';
          if (ev.clearMarks) this.grid.showMarks(ZERO);
          if (ev.kind === 'free') {
            if (ev.retrigger) { audio.play('extra_rounds'); await this.toast(`+${this.cfg.rules.retrigger_spins} spins`); }
            spinsLeft = ev.spinsLeft ?? 0; this.setSpinsLeft(spinsLeft);
            if (!ev.capped && ev.spinWin >= 2500) await this.tier(ev.spinWin, PACE.tierFree);
            await wait(PACE.betweenFreeSpins);
          } else await wait(ev.spinWin > 0 ? PACE.endOfSpin : 0.05);
          break;
        case 'fs_intro':
          spinsLeft = ev.awarded;
          await this.fightIntro(ev);
          break;
        case 'fs_outro':
          audio.play('fight_over');
          if (!ev.capped && this.cfg.market.host) {
            const total = this.fromH(ev.win);
            this.say('cheque', 0.5);
            const p = this.panel(`<h1 class="d ov-h">Title Fight <span>over</span></h1><span class="d ov-s">You have won ${total}</span><span class="d ov-s">in ${ev.spins} free spins</span><span class="ov-hint">Press anywhere to continue</span>${this.cheque(`<div class="d amt" id="fsAmt">${total}</div>`)}`, { red: true });
            this.fitAmount($('fsAmt'), total);
            await p;
          } else if (!ev.capped) await this.panel(`<h1 class="d ov-h">Title Fight <span>over</span></h1><span class="d ov-s">You have won</span><div class="d ov-total">${this.fromH(ev.win)}</div><span class="d ov-s">in ${ev.spins} free spins</span><span class="ov-hint">Press anywhere to continue</span>`, { red: true });
          break;
        case 'round_end':
          if (ev.capped) { audio.play('knockout'); this.say('knockout', 0.6, true); await this.panel(`<h1 class="d ov-h big">${this.cfg.theme.cap_name}!</h1><div class="d ov-total">${this.fromH(ev.win)}</div><span class="d ov-s">Lights out. Max win.</span><span class="ov-hint">Press anywhere to continue</span>${this.host('belt')}`, { red: true }); }
          else if (!res.round.free_spins && ev.win >= 1000) await this.tier(ev.win, PACE.tierMs);
          if (this.fight) this.setFight(false);
          this.balance = res.balance_minor; this.net = res.net_position_minor;
          if (ev.win > 0) { this.showWin(ev.win); $('strip2').innerHTML = res.round.free_spins ? 'Title Fight over' : ''; }
          else this.strip(this.cfg.market.turbo ? 'Hold space for turbo spin' : 'Place your bet', '');
          void bet;
          break;
      }
    }
  }

  private async evaluate(ev: Extract<Ev, { t: 'eval' }>) {
    audio.play(ev.stepWin >= 500 ? 'hit_big' : 'hit_small');
    if (this.gore === 2) audio.play('blood_splat', { gain: 0.7 });
    if (ev.capped) gsap.globalTimeline.timeScale(0.35); // the finishing blow lands in slow motion
    if (ev.stepWin >= 500) this.flash();
    const pulse = this.grid.highlight(ev.clusters);
    const big = ev.stepWin > 100; // more than the stake: allowed a little more show
    for (const cl of ev.clusters) {
      this.popup(cl);
      $('strip2').innerHTML = `<img src="${this.sym(cl.symbol)}" alt="${this.cfg.theme.symbols[cl.symbol].name}"><span>x${cl.size} pays ${this.fromH(Math.round(cl.pay * 100))}</span>`;
      await wait(ev.clusters.length > 1 ? PACE.perCluster : PACE.evalHold + (big ? 0.15 : 0));
    }
    await pulse;
    if (ev.capped) this.applySpeed();
    if (this.fight) this.hidePopup(); // base game: the last pay stays up until the chain ends
    this.showWin(ev.roundWin);
    this.grid.showMarks(ev.marksAfter, true); audio.play('damage_up');
    await wait(PACE.afterMarks);
  }

  private hidePopup() { gsap.to($('popup'), { opacity: 0, duration: 0.15 }); }

  private popup(cl: Cluster) {
    const { x, y } = this.grid.cellCentre(cl.cells), p = $('popup');
    p.innerHTML = cl.multiplier > 1 ? `${this.fromH(Math.round(cl.base_pay * 100))} <b>x${cl.multiplier}</b>` : this.fromH(Math.round(cl.pay * 100));
    p.style.left = `${Math.min(560, Math.max(100, x))}px`; p.style.top = `${y}px`;
    gsap.fromTo(p, { opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1, duration: 0.16, ease: 'back.out(2)' });
  }

  private setSpinsLeft(n: number) {
    $('spinsLabel').textContent = n === 0 ? 'Final' : 'Spins left';
    $('spinsLeft').textContent = n === 0 ? 'spin' : String(n);
    $('spinsLeft').style.fontSize = n === 0 ? '44px' : '';
  }

  private setFight(on: boolean) {
    this.fight = on;
    this.applySpeed(); this.refresh();
    this.stage.classList.toggle('fight', on);
    $('buySign').hidden = on || !this.cfg.buys;
    $('spinsSign').hidden = !on;
    $('beltCap').textContent = on ? `3 belts in one spin add ${this.cfg.rules.retrigger_spins} spins` : 'Land 3 belts to start the Title Fight';
    if (!on) { this.grid.showMarks(ZERO); this.belts(0, false); }
    audio.music(on ? 'fight' : 'base');
  }

  private async fightIntro(ev: Extract<Ev, { t: 'fs_intro' }>) {
    if (!ev.bought) await wait(0.7);
    audio.play('bell_intro'); audio.play('crowd_roar', { gain: 0.8 });
    this.say(ev.preheated ? 'grudge' : 'main_event', 0.5, true);
    await this.panel(`<h1 class="d ov-h">It's a <span>Title Fight</span></h1><span class="d ov-s">You have won</span><div class="ov-card"><img src="./assets/ui/roundcard.webp" alt=""><div class="d">${ev.awarded}</div></div><span class="d ov-s">Free spins</span><span class="ov-hint">Press anywhere to continue</span>${this.host(ev.preheated ? 'grudge' : 'main_event')}`, { red: true });
    this.setFight(true);
    this.setSpinsLeft(ev.awarded);
    $('strip2').innerHTML = `Spins left ${ev.awarded}`;
    this.grid.clearHighlight();
    if (ev.preheated) { this.grid.showMarks(ev.startMarks, true); audio.play('grudge_stamp'); await this.toast(this.cfg.buys?.super.name ?? 'Grudge Match', 1.0); }
    else this.grid.showMarks(ev.startMarks);
    await wait(0.35);
  }

  private async tier(h: number, ms: number) {
    const x = h / 100;
    const tiers = this.cfg.theme.win_tiers;
    let name = '';
    for (const t of tiers) if (x >= t.min) name = t.name;
    if (!name) return;
    const level = Math.max(0, tiers.findIndex(t => t.name === name));
    audio.play(['tier_rocked', 'tier_brutal', 'tier_savage', 'tier_goated'][level]);
    if (level > 0) this.say(['', 'brutal', 'savage', 'cheque'][level]); // no line for Rocked: it comes up too often
    // With the host on, Dana holds the amount on his cheque; otherwise it sits on the gold plate.
    const amount = this.cfg.market.host ? this.cheque('<div class="d amt" id="tierAmt"></div>')
      : '<div class="ov-plate"><img src="./assets/ui/plate.webp" alt=""><div class="d" id="tierAmt"></div></div>';
    const p = this.panel(`<h1 class="d ov-h big">${name}!</h1>${amount}`, { red: true, autoMs: ms });
    const o = { v: 0 }, el = document.getElementById('tierAmt')!;
    if (this.cfg.market.host) this.fitAmount(el, this.fromH(h));
    audio.loop('count_loop');
    gsap.to(o, { v: h, duration: Math.min(1.6, ms / 1600), ease: 'power1.out', onUpdate: () => { el.textContent = this.fromH(Math.round(o.v / 5) * 5); },
      onComplete: () => { audio.stopLoop('count_loop'); audio.play('count_end'); } });
    await p;
  }

  // ---------- rules and paytable, generated from the config ----------
  private closeModal() { $('modal').hidden = true; $('modal').innerHTML = ''; }
  private openRules() {
    const c = this.cfg, t = c.theme, m = c.market, sizes = Object.keys(c.paytable);
    const head = t.symbols.slice(0, 8).map(s => `<th><img src="${this.sym(s.id)}" alt="${s.name}"></th>`).join('');
    const rows = sizes.map(k => `<tr><td>${k}</td>${c.paytable[k].map(v => `<td>${this.money(Math.round(v * 100) * this.bet / 100)}</td>`).join('')}</tr>`).join('');
    const award = Object.entries(c.rules.free_spins_award).map(([n, s]) => `<li>${n === '6' ? '6 or more' : n} belts: ${s} free spins</li>`).join('');
    const ladder = m.bet_ladder_minor;
    const buys = c.buys ? `<h3 class="d">Buy Free Spins</h3><ul>
      <li><b>${c.buys.standard.name}</b> costs ${c.buys.standard.price}x your bet and takes you straight into the Title Fight with 10, 12 or 15 free spins.</li>
      <li><b>${c.buys.super.name}</b> costs ${c.buys.super.price}x your bet. You get the same Title Fight, and every cell starts with x5, x10 or x15 Damage.</li>
      <li>Prices follow your bet. Tap a buy button once to choose it, then again to confirm. Nothing is charged until you confirm.</li></ul>` : '';
    $('modal').innerHTML = `<div class="sheet" role="dialog" aria-label="How to play">
      <button class="btn close" id="closeModal">Close</button>
      <h2 class="d">${t.name}</h2>
      <p>Land clusters of matching fight gear in the ring. Every win can start a Takedown chain, and Damage builds up on the canvas to multiply the wins that follow.</p>
      <h3 class="d">How to play</h3><ul>
        <li>Choose your bet with the minus and plus buttons, from ${this.money(ladder[0])} to ${this.money(ladder[ladder.length - 1])}, then press Spin.</li>
        ${m.turbo ? '<li>Hold the Space bar for faster spins.</li>' : ''}
        ${m.autoplay ? '<li>Autoplay plays 25 spins in a row for you. Press it again at any time to stop.</li>' : ''}
        <li>Wins are added to your credit at the end of each round.</li></ul>
      <h3 class="d">Paytable at your current bet (${this.money(this.bet)})</h3>
      <div class="scroll-x"><table><thead><tr><th>Cluster</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
      <p>A cluster is ${c.rules.min_cluster} or more matching symbols touching side by side or above and below. Diagonals don't count. Clusters of 15 or more pay the 15+ amount, and several clusters can pay on the same spin.</p>
      <h3 class="d">Takedown and Ground &amp; Pound</h3><ul>
        <li>After a win, every reel holding a winning symbol slides down one row. The bottom symbol drops off and a new one drops in at the top. Reels without a winning symbol stay put.</li>
        <li>The new grid pays again, and the chain keeps going for as long as each slide brings a new win. That chain is the Ground &amp; Pound.</li>
        <li>In the base game, a chain follows the first win of a spin ${(c.base_nudge_probability * 100).toFixed(1)}% of the time. In the Title Fight, every win starts a chain.</li></ul>
      <h3 class="d">Damage</h3><ul>
        <li>Damage marks sit on the cells of the ring, not on the symbols, so they stay where they are when the reels slide.</li>
        <li>A cluster's win is multiplied by the total Damage on the cells it covers. With no Damage underneath, it pays its normal amount.</li>
        <li>After a cluster pays, each of its cells gains +1 Damage, ready for the next win.</li>
        <li>In the base game, Damage clears at the end of each spin. In the Title Fight, it stays for the whole bonus.</li></ul>
      <h3 class="d">Scatter</h3>
      <div class="scatter-info"><img src="${this.sym(8)}" alt="${t.symbols[8].name}"><div>
        <p>The <b>${t.symbols[8].name}</b> is the scatter. It doesn't need to be in a cluster and pays nothing on its own. Collect 3 or more in one spin to start the Title Fight free spins.</p><ul>
        ${award}</ul>
        <p>Belts count when they land and when they slide in during a chain, and each belt counts once, even after it slides off. The belt counter beside the ring keeps track.</p></div></div>
      <h3 class="d">Title Fight free spins</h3><ul>
        <li>Every win starts a Takedown chain, and Damage stays on the ring for the whole bonus.</li>
        <li>Land 3 or more belts on a single free spin to win ${c.rules.retrigger_spins} more free spins. This can happen any number of times.</li>
        ${m.turbo ? '<li>During the Title Fight, tap the spin button to switch between normal and turbo speed.</li>' : ''}</ul>
      ${buys}
      <h3 class="d">Maximum win</h3>
      <p>The most you can win in one round is ${c.rules.max_win.toLocaleString('en-US')}x your bet. Reach it and it's a ${t.cap_name}: you are paid the maximum straight away and the round ends, along with any free spins still to play.</p>
      <h3 class="d">Return to player</h3>
      <p>The theoretical return to player is ${c.rtp_target}. This is an average over a very large number of rounds; any single session can be higher or lower.</p>
      <p>Malfunction voids all pays and plays.</p></div>`;
    $('modal').hidden = false;
    $('closeModal').addEventListener('click', () => this.closeModal());
    $('modal').addEventListener('click', ev => { if (ev.target === $('modal')) this.closeModal(); }, { once: true });
  }
}
