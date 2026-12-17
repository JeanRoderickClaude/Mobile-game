import Phaser from 'phaser';
import { COLORS, GAME_WIDTH } from '../config';
import { Character } from '../entities/Character';
import { loadPaintedPip, wantsPipGender } from '../entities/paintedPip';
import { LOOK_KEY, defaultLook, type PlayerLook } from '../entities/cosmetics';
import { CATEGORIES, DEFAULTS, ITEMS, availableFor, type BodyId, type ItemCategory, type ShopItem } from '../data/items';
import { buy, equip, equippedId, equippedLook, getCoins, getGender, owns, setGender } from '../systems/save';
import { CoinLabel, FONT, FONT_BOLD, makeButton, type Button } from '../ui/widgets';

const TAB_LABELS: Record<ItemCategory, string> = { hat: 'Hats', outfit: 'Outfits', sign: 'Signs', haircolor: 'Hair' };

/** A tile in the grid: the default item of a category or a shop item. */
interface Entry {
  id: string;
  name: string;
  price: number; // 0 for defaults
  /** The name where the painted Pip shows the item differently (the default hat: "No hat"). */
  paintedName?: string;
}

interface Tile {
  entry: Entry;
  frame: Phaser.GameObjects.Rectangle;
  status: Phaser.GameObjects.Text;
  mini: Character;
  name: Phaser.GameObjects.Text;
}

const TILE_W = 124;
const TILE_H = 150;
const COLS = [74, 208, 342, 476]; // four tiles a row, two rows: up to eight tiles per tab
const ROWS = [620, 784];
const TAB_STEP = 134;
const TAB_Y = 506;
// The large preview: feet on PREVIEW_Y at PREVIEW_SCALE (3.05 before the painted Pip). The tallest sign (103 units)
// then ends at y 69, under the header's Back button and title.
const PREVIEW_Y = 436;
const PREVIEW_SCALE = 3.55;

/**
 * The locker room shop. The big character previews whatever tile is tapped;
 * the action button below buys or equips it. Only equipping changes the look
 * used in the game.
 */
export class LockerScene extends Phaser.Scene {
  private category: ItemCategory = 'hat';
  private selected = '';
  private preview!: Character;
  private previewName!: Phaser.GameObjects.Text;
  private balance!: CoinLabel;
  private tabs = new Map<ItemCategory, { bg: Phaser.GameObjects.Rectangle; label: Phaser.GameObjects.Text }>();
  private grid: Phaser.GameObjects.GameObject[] = [];
  private tiles: Tile[] = [];
  private action!: Button;
  private gender: BodyId = 'male';
  private startCategory: ItemCategory = 'hat';

  constructor() {
    super('locker');
  }

  init(data?: { category?: ItemCategory }): void {
    this.startCategory = data?.category ?? 'hat';
  }

  preload(): void {
    loadPaintedPip(this);
  }

  create(): void {
    const cx = GAME_WIDTH / 2;
    this.cameras.main.setBackgroundColor(COLORS.background);
    this.tabs.clear();
    this.grid = [];
    this.tiles = [];
    this.gender = getGender();

    makeButton(this, 80, 45, 'Back', () => this.scene.start('menu'), 120, 50);
    this.add.text(cx, 45, 'Locker', { fontFamily: FONT_BOLD, fontSize: '32px', color: '#ffffff' }).setOrigin(0.5);
    this.balance = new CoinLabel(this, 0, 45, getCoins());
    this.alignBalance();

    // The character in front view, drawn large on a floor shadow. Signs reach well above the head.
    // The tiles below show items top-down, as they look in a run.
    this.add.circle(cx, 288, 168, 0xffffff, 0.05);
    this.add.ellipse(cx, PREVIEW_Y, 170, 28, 0x000000, 0.3);
    this.preview = new Character(this, cx, PREVIEW_Y, equippedLook(), { view: 'front', pip: true }).setScale(PREVIEW_SCALE);
    this.previewName = this.add.text(cx, 463, '', { fontFamily: FONT_BOLD, fontSize: '26px', color: '#ffffff' }).setOrigin(0.5);

    // A tab shows only when the shop sells something in it besides the default; the visible ones are centred.
    const shown = this.shownCategories();
    shown.forEach((category, i) => {
      const x = cx + (i - (shown.length - 1) / 2) * TAB_STEP;
      const bg = this.add.rectangle(x, TAB_Y, 124, 52, 0x34374a).setStrokeStyle(2, 0xffffff, 0.3).setInteractive({ useHandCursor: true });
      const label = this.add.text(x, TAB_Y, TAB_LABELS[category], { fontFamily: FONT_BOLD, fontSize: '20px', color: '#ffffff' }).setOrigin(0.5);
      bg.on('pointerup', () => this.showCategory(category));
      this.tabs.set(category, { bg, label });
    });

    this.action = makeButton(this, cx, 905, '', () => this.onAction(), 320, 66);

    // The He / She switch, only with ?pipgender=1 in the URL (a gender already saved works without it).
    if (wantsPipGender()) {
      (['male', 'female'] as BodyId[]).forEach((g, i) => {
        const y = 250 + i * 64;
        const on = this.gender === g;
        const bg = this.add.rectangle(52, y, 76, 52, on ? 0xf2c94c : 0x34374a).setStrokeStyle(2, 0xffffff, 0.3).setInteractive({ useHandCursor: true });
        this.add.text(52, y, g === 'male' ? 'He' : 'She', { fontFamily: FONT_BOLD, fontSize: '20px', color: on ? '#1d1f2b' : '#ffffff' }).setOrigin(0.5);
        bg.on('pointerup', () => {
          if (this.gender === g) return;
          setGender(g);
          this.scene.restart({ category: this.category });
        });
      });
    }

    this.input.keyboard!.once('keydown-ESC', () => this.scene.start('menu'));
    this.showCategory(shown.includes(this.startCategory) ? this.startCategory : shown[0] ?? 'hat');
  }

  /** The categories with at least one item for sale (the defaults do not count). */
  private shownCategories(): ItemCategory[] {
    return CATEGORIES.filter((c) => ITEMS.some((item) => item.category === c));
  }

  private entries(category: ItemCategory): Entry[] {
    const d = DEFAULTS[category];
    const defaults: Entry = { id: d.id, name: d.name, price: 0, paintedName: d.paintedName };
    const items = ITEMS.filter((item) => item.category === category).sort((a, b) => a.price - b.price);
    return [defaults, ...items.map((item: ShopItem) => ({ id: item.id, name: item.name, price: item.price }))];
  }

  private showCategory(category: ItemCategory): void {
    this.category = category;
    for (const [c, tab] of this.tabs) {
      tab.bg.setFillStyle(c === category ? 0xf2c94c : 0x34374a);
      tab.label.setColor(c === category ? '#1d1f2b' : '#ffffff');
    }
    for (const o of this.grid) o.destroy();
    this.grid = [];
    this.tiles = [];

    this.entries(category).forEach((entry, i) => {
      const x = COLS[i % 4];
      const y = ROWS[Math.floor(i / 4)];
      const frame = this.add.rectangle(x, y, TILE_W, TILE_H, 0x2a2d3c).setInteractive({ useHandCursor: true });
      frame.on('pointerup', () => this.select(entry.id));
      // Mini character wearing just this item on top of the default look.
      // Hair colour tiles go bare-headed, so the hair shows from above.
      const look: PlayerLook = { ...defaultLook(this.gender), [LOOK_KEY[category]]: entry.id, ...(category === 'haircolor' ? { hat: 'none' } : {}) };
      // Front view, like the large preview, so a tile shows exactly what the preview will show.
      const mini = new Character(this, x, y + 27, look, { view: 'front', pip: true }).setScale(0.95);
      const name = this.add.text(x, y + 38, this.nameOf(entry, mini), { fontFamily: FONT, fontSize: '15px', color: '#ffffff' }).setOrigin(0.5);
      const status = this.add.text(x, y + 60, '', { fontFamily: FONT_BOLD, fontSize: '14px', color: '#ffffff' }).setOrigin(0.5);
      this.grid.push(frame, mini, name, status);
      this.tiles.push({ entry, frame, status, mini, name });
    });
    this.select(equippedId(category));
  }

  private select(id: string): void {
    this.selected = id;
    // The hair colour preview goes bare-headed so the colour shows.
    const look: PlayerLook = { ...equippedLook(), [LOOK_KEY[this.category]]: id, ...(this.category === 'haircolor' ? { hat: 'none' } : {}) };
    this.preview.setLook(look);
    this.refresh();
  }

  /** Redraws tile states, the preview label and the action button for the current selection. */
  private refresh(): void {
    const coins = getCoins();
    this.balance.setValue(coins);
    this.alignBalance();
    for (const t of this.tiles) {
      const { id, price } = t.entry;
      const isSelected = id === this.selected;
      t.frame.setStrokeStyle(isSelected ? 4 : 2, isSelected ? 0xf2c94c : 0xffffff, isSelected ? 1 : 0.2);
      // An item the shown body has no art for: the tile is dimmed (its figure shows the slot's default) and cannot be bought or equipped.
      const away = !availableFor(id, this.gender);
      t.mini.setAlpha(away ? 0.35 : 1);
      t.name.setAlpha(away ? 0.5 : 1);
      if (away) t.status.setText(this.notFor()).setColor('#b5b7c0');
      else if (equippedId(this.category) === id) t.status.setText('EQUIPPED').setColor('#7be08f');
      else if (owns(this.category, id)) t.status.setText('OWNED').setColor('#b5b7c0');
      else t.status.setText(`${price} coins`).setColor(coins >= price ? '#f2c94c' : '#e07a7a');
    }

    const entry = this.tiles.find((t) => t.entry.id === this.selected)?.entry;
    if (!entry) return;
    this.previewName.setText(this.nameOf(entry, this.preview));
    if (!availableFor(entry.id, this.gender)) {
      this.action.setText(this.notFor());
      this.action.setEnabled(false);
    } else if (equippedId(this.category) === entry.id) {
      this.action.setText('Equipped');
      this.action.setEnabled(false);
    } else if (owns(this.category, entry.id)) {
      this.action.setText('Equip');
      this.action.setEnabled(true);
    } else {
      this.action.setText(`Buy for ${entry.price}`);
      this.action.setEnabled(coins >= entry.price);
    }
  }

  /** The default hat reads "No hat" (its paintedName in shop.json) where the painted Pip wears it (bare-headed). */
  private nameOf(entry: Entry, shown: Character): string {
    return entry.paintedName && shown.isPainted() ? entry.paintedName : entry.name;
  }

  /** The text on a tile and the button for an item the shown Pip has no art for. */
  private notFor(): string {
    return this.gender === 'female' ? 'Not for her yet' : 'Not for him yet';
  }

  private onAction(): void {
    const id = this.selected;
    if (!availableFor(id, this.gender)) return;
    if (owns(this.category, id)) {
      equip(this.category, id);
    } else {
      const item = ITEMS.find((i) => i.id === id);
      if (!item || !buy(item)) return;
    }
    this.refresh();
  }

  private alignBalance(): void {
    this.balance.x = GAME_WIDTH - 20 - this.balance.labelWidth;
  }
}
