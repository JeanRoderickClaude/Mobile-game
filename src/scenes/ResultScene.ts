import Phaser from 'phaser';
import { GAME_HEIGHT, GAME_WIDTH } from '../config';
import { CoinLabel, FONT, FONT_BOLD, makeButton } from '../ui/widgets';
import { startChapter } from '../story/story';
import { formatTime, type CheckpointState, type GameSceneData } from './GameScene';

export interface ResultData {
  outcome: 'caught' | 'complete';
  elapsedMs: number;
  /** Coins picked up during the run: paid out when complete, lost when caught. */
  coins: number;
  /** Speed bonus paid on top of the coins (0 when caught). */
  bonus: number;
  /** Saved balance after the payout. */
  balance: number;
  levelIndex: number;
  hasNextLevel: boolean;
  /** Set when the run was a story chapter: buttons lead through chapters instead of levels. */
  chapterIndex?: number;
  hasNextChapter: boolean;
  /** Chapter 8: marchers who reached the end with Pip (shown when set). */
  marchers?: number;
  /** Chapter 8: the ending their number picks (Silenced, Standoff, Big Noise), shown under it when set. */
  ending?: string;
  /** Caught past a checkpoint: Try again restarts there. */
  checkpoint?: CheckpointState;
}

/** Overlay shown on top of the paused GameScene. */
export class ResultScene extends Phaser.Scene {
  constructor() {
    super('result');
  }

  create(data: ResultData): void {
    const cx = GAME_WIDTH / 2;
    const cy = GAME_HEIGHT / 2;
    const caught = data.outcome === 'caught';
    const story = data.chapterIndex !== undefined;
    const next = !caught && (story ? data.hasNextChapter : data.hasNextLevel);
    const buttons = 2 + (next ? 1 : 0);
    const marchRow = !caught && data.marchers !== undefined ? (data.ending ? 80 : 40) : 0;
    const panelH = (caught ? 260 : 400) + marchRow + buttons * 70;
    const top = cy - panelH / 2;

    this.add.rectangle(cx, cy, GAME_WIDTH, GAME_HEIGHT, 0x000000, 0.6);
    this.add.rectangle(cx, cy, 440, panelH, caught ? 0x7a1f1f : 0x1f6b3a, 0.95).setStrokeStyle(4, 0xffffff, 0.8);

    this.add.text(cx, top + 55, caught ? 'Caught' : 'Route complete', { fontFamily: FONT_BOLD, fontSize: '44px', color: '#ffffff' }).setOrigin(0.5);
    const body = { fontFamily: FONT, fontSize: '26px', color: '#ffffff' };
    let y: number;
    if (caught) {
      this.add.text(cx, top + 120, 'The police spotted you.', body).setOrigin(0.5);
      // Past a checkpoint only the coins picked up since it are lost: Try again restores the rest.
      const n = data.coins - (data.checkpoint?.coins ?? 0);
      const lost = n > 0 ? `You lost ${n} coin${n === 1 ? '' : 's'}.` : 'You had no coins to lose.';
      this.add.text(cx, top + 165, lost, { ...body, color: n > 0 ? '#ffd0d0' : '#ffffff' }).setOrigin(0.5);
      if (data.checkpoint) this.add.text(cx, top + 210, 'Try again starts at the checkpoint.', { ...body, fontSize: '20px', color: '#d0f5d8' }).setOrigin(0.5);
      y = top + 260;
    } else {
      this.add.text(cx, top + 115, `Time: ${formatTime(data.elapsedMs)}`, body).setOrigin(0.5);
      if (marchRow) this.add.text(cx, top + 155, `Marchers: ${data.marchers}`, { ...body, fontFamily: FONT_BOLD, color: '#ffd0ec' }).setOrigin(0.5);
      if (data.ending) this.add.text(cx, top + 195, data.ending, { ...body, fontFamily: FONT_BOLD, fontSize: '30px', color: data.ending === 'Big Noise' ? '#ffd23f' : data.ending === 'Standoff' ? '#9fe3ff' : '#c9c9d4' }).setOrigin(0.5);
      const o = marchRow;
      const row = (ry: number, label: string, value: string, bold = false) => {
        const style = { ...body, fontFamily: bold ? FONT_BOLD : FONT };
        this.add.text(cx - 170, ry, label, style).setOrigin(0, 0.5);
        this.add.text(cx + 170, ry, value, style).setOrigin(1, 0.5);
      };
      row(top + o + 175, 'Coins collected', `+${data.coins}`);
      row(top + o + 215, 'Speed bonus', `+${data.bonus}`);
      this.add.rectangle(cx, top + o + 243, 340, 2, 0xffffff, 0.7);
      row(top + o + 272, 'Earned', `+${data.coins + data.bonus}`, true);
      this.add.text(cx - 170, top + o + 330, 'Balance', body).setOrigin(0, 0.5);
      const balance = new CoinLabel(this, 0, top + o + 330, data.balance);
      balance.x = cx + 170 - balance.labelWidth;
      y = top + o + 400;
    }

    // Restarting a chapter skips its intro; "Next chapter" plays the next intro.
    const restart = () => this.restart({ levelIndex: data.levelIndex, chapterIndex: data.chapterIndex, checkpoint: caught ? data.checkpoint : undefined });
    makeButton(this, cx, y, caught ? 'Try again' : story ? 'Replay' : 'Restart', restart);
    if (next && story) makeButton(this, cx, (y += 70), 'Next chapter', () => this.nextChapter(data.chapterIndex! + 1));
    else if (next) makeButton(this, cx, (y += 70), 'Next level', () => this.restart({ levelIndex: data.levelIndex + 1 }));
    makeButton(this, cx, y + 70, story ? 'Chapters' : 'Menu', () => this.leave(story ? 'chapters' : 'menu'));

    const kb = this.input.keyboard!;
    kb.once('keydown-ENTER', restart);
    kb.once('keydown-SPACE', restart);
    kb.once('keydown-R', restart);
    kb.once('keydown-ESC', () => this.leave(story ? 'chapters' : 'menu'));
  }

  private restart(data: GameSceneData): void {
    this.scene.start('game', data);
  }

  private nextChapter(index: number): void {
    this.scene.stop('game');
    startChapter(this, index);
  }

  private leave(key: 'menu' | 'chapters'): void {
    this.scene.stop('game');
    this.scene.start(key);
  }
}
