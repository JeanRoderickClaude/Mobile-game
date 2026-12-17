import Phaser from 'phaser';
import { COLORS, DIFFICULTIES, GAME_WIDTH, type Difficulty } from '../config';
import { Character } from '../entities/Character';
import { PRACTICE_LEVEL_INDEX } from '../levels';
import { clearNotices, equippedLook, getCoins, getDifficulty, getNotices, getShowFps, setDifficulty, setShowFps } from '../systems/save';
import { HintCard } from '../ui/hintCard';
import { CoinLabel, FONT, FONT_BOLD, makeButton } from '../ui/widgets';

/** Police mode's menu button is on unless the build sets VITE_POLICE_MODE=off (store builds). */
const POLICE_MODE_ON = import.meta.env.VITE_POLICE_MODE !== 'off';

/** First screen: title, coin balance, the current look, Play (the chapter map), Locker, Police mode and the difficulty choice. */
export class MenuScene extends Phaser.Scene {
  constructor() {
    super('menu');
  }

  create(): void {
    const cx = GAME_WIDTH / 2;
    this.cameras.main.setBackgroundColor(COLORS.background);

    this.add.text(cx, 158, 'TACET', { fontFamily: FONT_BOLD, fontSize: '88px', color: '#ff3fa4', stroke: '#000', strokeThickness: 7 }).setLetterSpacing(6).setOrigin(0.5);
    // One word: the title sits lower and larger than the old two-line one, with the tagline closer under it.
    this.add.text(cx, 236, 'Reach the finish. Avoid the police.', { fontFamily: FONT, fontSize: '22px', color: '#b5b7c0' }).setOrigin(0.5);

    // The player as they will look in a run.
    this.add.circle(cx, 395, 92, 0xffffff, 0.06);
    const preview = new Character(this, cx, 405, equippedLook()).setScale(3.1);
    this.tweens.add({ targets: preview, y: 395, duration: 900, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });

    const balance = new CoinLabel(this, 0, 540, getCoins(), 36);
    balance.x = cx - balance.labelWidth / 2;

    const play = () => this.scene.start('chapters');
    makeButton(this, cx, 620, 'Play', play, 280, 66);
    makeButton(this, cx, 698, 'Locker', () => this.scene.start('locker'), 280, 66);
    // Police mode, a separate game mode; hidden by the build setting VITE_POLICE_MODE=off.
    if (POLICE_MODE_ON) makeButton(this, cx, 776, 'Police mode', () => this.scene.start('police'), 280, 66);
    this.buildDifficultyPicker(cx, POLICE_MODE_ON ? 884 : 836);
    this.buildFpsToggle(36);
    // A practice level for the chase and search system; hidden by the build setting VITE_PRACTICE_LEVEL=off.
    if (PRACTICE_LEVEL_INDEX >= 0) {
      makeButton(this, GAME_WIDTH - 72, 36, 'Practice', () => this.scene.start('game', { levelIndex: PRACTICE_LEVEL_INDEX }), 124, 44);
    }

    const bindKeys = () => {
      const kb = this.input.keyboard!;
      kb.once('keydown-ENTER', play);
      kb.once('keydown-SPACE', play);
      kb.once('keydown-L', () => this.scene.start('locker'));
      if (POLICE_MODE_ON) kb.once('keydown-P', () => this.scene.start('police'));
    };
    // One card, once, when a load took retired items out of the save. The keys wait until it is closed.
    const text = shopCardText();
    if (text) {
      clearNotices();
      // A layer under the card takes the closing tap, so it never presses a button below; it goes a moment after the card.
      const blocker = this.add.rectangle(GAME_WIDTH / 2, 480, GAME_WIDTH, 960, 0x000000, 0.45).setDepth(119).setInteractive();
      new HintCard(this, text, () => {
        this.time.delayedCall(350, () => blocker.destroy());
        bindKeys();
      });
    } else bindKeys();
  }

  /** A small "Show FPS" switch in the top left. The choice is saved at once and read by the game scene. */
  private buildFpsToggle(y: number): void {
    const x = 84;
    const bg = this.add.rectangle(x, y, 140, 44, 0x34374a).setStrokeStyle(2, 0xffffff, 0.3).setInteractive({ useHandCursor: true });
    const label = this.add.text(x, y, '', { fontFamily: FONT_BOLD, fontSize: '18px', color: '#ffffff' }).setOrigin(0.5);
    const refresh = () => {
      const on = getShowFps();
      bg.setFillStyle(on ? 0xf2c94c : 0x34374a);
      label.setText(`Show FPS: ${on ? 'On' : 'Off'}`).setColor(on ? '#1d1f2b' : '#ffffff');
    };
    bg.on('pointerup', () => {
      setShowFps(!getShowFps());
      refresh();
    });
    refresh();
  }

  /** Segmented Relaxed / Normal switch with a line explaining them. The choice is saved at once. */
  private buildDifficultyPicker(cx: number, y: number): void {
    this.add.text(cx, y - 44, 'Difficulty', { fontFamily: FONT, fontSize: '20px', color: '#b5b7c0' }).setOrigin(0.5);
    const keys = Object.keys(DIFFICULTIES) as Difficulty[];
    const width = 140;
    const parts = keys.map((key, i) => {
      const x = cx + (i - (keys.length - 1) / 2) * width;
      const bg = this.add.rectangle(x, y, width - 6, 52, 0x34374a).setStrokeStyle(2, 0xffffff, 0.3).setInteractive({ useHandCursor: true });
      const label = this.add.text(x, y, DIFFICULTIES[key].label, { fontFamily: FONT_BOLD, fontSize: '22px', color: '#ffffff' }).setOrigin(0.5);
      bg.on('pointerup', () => {
        setDifficulty(key);
        refresh();
      });
      return { key, bg, label };
    });
    const refresh = () => {
      for (const p of parts) {
        const on = p.key === getDifficulty();
        p.bg.setFillStyle(on ? 0xf2c94c : 0x34374a);
        p.label.setColor(on ? '#1d1f2b' : '#ffffff');
      }
    };
    refresh();
    const note = { fontFamily: FONT, fontSize: '18px', color: '#b5b7c0', align: 'center' };
    this.add.text(cx, y + 48, 'Normal is the intended experience.\nRelaxed is more forgiving.', note).setOrigin(0.5);
  }
}

/**
 * The text of the menu's one-time card about items taken out of the shop, or null when the save has no notice.
 * The coins are already in the balance: the card only says how many.
 */
function shopCardText(): string | null {
  const notices = getNotices();
  if (!notices.length) return null;
  const coins = notices.reduce((sum, n) => sum + n.refunded.reduce((a, r) => a + r.coins, 0), 0);
  const worn = notices.some((n) => n.reset.length > 0);
  const lines = ['Some items were taken out of the shop.'];
  if (coins > 0) lines.push(`You got ${coins} coins back for them.`);
  if (worn) lines.push('What you wore from them is back to the default.');
  return lines.join(' ');
}
