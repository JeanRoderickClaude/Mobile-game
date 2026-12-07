import Phaser from 'phaser';
import { COLORS, GAME_HEIGHT, GAME_WIDTH } from './config';
import { ChapterMapScene } from './scenes/ChapterMapScene';
import { DialogueScene } from './scenes/DialogueScene';
import { GameScene } from './scenes/GameScene';
import { LockerScene } from './scenes/LockerScene';
import { MenuScene } from './scenes/MenuScene';
import { PoliceScene } from './scenes/PoliceScene';
import { ResultScene } from './scenes/ResultScene';
import { warmBackdrops } from './story/backdrops';

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: GAME_WIDTH,
  height: GAME_HEIGHT,
  backgroundColor: COLORS.background,
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  // Two touch points: one for the joystick, one spare (e.g. a button tap).
  input: { activePointers: 2 },
  // The first scene in the list starts on load.
  scene: [MenuScene, GameScene, ResultScene, LockerScene, ChapterMapScene, DialogueScene, PoliceScene],
});

warmBackdrops();

// Exposed in development only, for browser-console debugging and automated tests.
if (import.meta.env.DEV) (window as unknown as { game: Phaser.Game }).game = game;
