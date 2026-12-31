import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Style3D } from '../../core/models';
import { LOOKS_3D } from './board-looks';
import { DESK_PROPS, forgetDeskModels } from './desk-props';
import { DESK_HOME } from './desk-camera';
import { initialSquares, isWebGLAvailable, LuxeBoardScene } from './luxe-board-scene';
import { disposeLuxeMaterials, makeLuxeMaterials } from './luxe-pieces';
import { DESK_PROP_URLS } from './scene-assets';

const LOOKS = Object.keys(LOOKS_3D) as Style3D[];

/** Jasmine counts an async spec's own work against its 5 s: building a scene is several seconds on a CI runner with no GPU */
const SLOW_SPEC_MS = 60_000;

describe('disposeLuxeMaterials', () => {
  it('is exercised on a look with stone pieces, whose materials carry a plain description of the marble', () => {
    expect(LOOKS_3D['marble-gold'].stone).toBeDefined();
    expect(makeLuxeMaterials(LOOKS_3D['marble-gold']).stone).toBeDefined();
  });

  for (const look of LOOKS) {
    it(`frees the four materials of ${look}, and only those`, () => {
      const mats = makeLuxeMaterials(LOOKS_3D[look]);
      const freed = [mats.gold, mats.lacquer, mats.trim, mats.groove].map((m) => spyOn(m, 'dispose'));
      expect(() => disposeLuxeMaterials(mats)).not.toThrow();
      freed.forEach((spy) => expect(spy).toHaveBeenCalledTimes(1));
    });
  }
});

describe('LuxeBoardScene', () => {
  const canvases: HTMLCanvasElement[] = [];
  let webgl: boolean | undefined;

  afterEach(() => {
    canvases.splice(0).forEach((c) => c.remove());
  });

  /** A scene on a canvas of its own: a disposed scene loses its context, so a canvas serves only one. */
  const sceneIn = (look: Style3D): LuxeBoardScene => {
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'width: 320px; height: 240px';
    document.body.appendChild(canvas);
    canvases.push(canvas);
    const scene = new LuxeBoardScene(canvas, { interactive: true, look });
    scene.setPosition(initialSquares(), false);
    return scene;
  };

  /** Skips the spec in a browser without WebGL */
  const needsWebGL = (): void => {
    webgl ??= isWebGLAvailable();
    if (!webgl) pending('no WebGL in this browser');
  };

  it('changes style from every look to every other, the stone one included', () => {
    needsWebGL();
    for (const from of LOOKS) {
      const scene = sceneIn(from);
      for (const to of [...LOOKS, from]) expect(() => scene.setLook(to)).withContext(`${from} -> ${to}`).not.toThrow();
      expect(() => scene.dispose()).withContext(`dispose after ${from}`).not.toThrow();
    }
  });

  it('can be disposed whichever look it shows (leaving a page must not fail)', () => {
    needsWebGL();
    for (const look of LOOKS) expect(() => sceneIn(look).dispose()).withContext(look).not.toThrow();
  });

  describe('in the desk view', () => {
    const deskIn = (): LuxeBoardScene => {
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'width: 320px; height: 240px';
      document.body.appendChild(canvas);
      canvases.push(canvas);
      const scene = new LuxeBoardScene(canvas, { interactive: true, look: 'classic-wood', environment: 'desk' });
      scene.setPosition(initialSquares(), false);
      return scene;
    };

    it('is built and disposed without failing, whether or not its pictures have arrived', async () => {
      needsWebGL();
      const early = deskIn();
      expect(() => early.dispose()).not.toThrow(); // the pictures are still on their way
      const late = deskIn();
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(() => late.dispose()).not.toThrow();
    }, SLOW_SPEC_MS);

    it('sends the camera to a named view, and back', () => {
      needsWebGL();
      const scene = deskIn();
      const goal = () => (scene as unknown as { deskGoal: { yaw: number; elev: number } }).deskGoal;
      scene.setView('side');
      expect(goal().yaw).toBeGreaterThan(0);
      scene.setView('low');
      expect(goal().elev).toBeLessThan(DESK_HOME.elev);
      scene.setView('reset');
      expect(goal().yaw).toBe(0);
      expect(goal().elev).toBeCloseTo(DESK_HOME.elev, 9);
      scene.dispose();
    });

    it('tells the page when the overhead view is asked for, and when a view takes it back', () => {
      needsWebGL();
      const reported: boolean[] = [];
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'width: 320px; height: 240px';
      document.body.appendChild(canvas);
      canvases.push(canvas);
      const scene = new LuxeBoardScene(canvas, { interactive: true, environment: 'desk', onTopViewChange: (t) => reported.push(t) });
      scene.setView('overhead');
      scene.setView('player');
      scene.setView('low'); // already out of the overhead view: nothing to report
      expect(reported).toEqual([true, false]);
      scene.dispose();
    });

    it('ignores the named views when the camera is fixed (the photo view)', () => {
      needsWebGL();
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'width: 320px; height: 240px';
      document.body.appendChild(canvas);
      canvases.push(canvas);
      const reported: boolean[] = [];
      const scene = new LuxeBoardScene(canvas, { interactive: true, environment: 'study', onTopViewChange: (t) => reported.push(t) });
      expect(() => scene.setView('overhead')).not.toThrow();
      expect(reported).toEqual([]);
      scene.dispose();
    });
  });

  describe('drawing only when something changed', () => {
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    /** Frames the scene has drawn since it was made (three counts each render() call) */
    const drawn = (scene: LuxeBoardScene): number =>
      (scene as unknown as { renderer: THREE.WebGLRenderer }).renderer.info.render.frame;
    /**
     * Over `ms`: the frames the scene drew, and the animation frames the browser offered (a slow runner offers far
     * fewer than 60 a second, so the counts are compared with each other, not with the clock)
     */
    const watch = async (scene: LuxeBoardScene, ms: number): Promise<{ drawn: number; offered: number }> => {
      const before = drawn(scene);
      let offered = 0;
      let on = true;
      const count = () => { if (on) { offered++; requestAnimationFrame(count); } };
      requestAnimationFrame(count);
      await sleep(ms);
      on = false;
      return { drawn: drawn(scene) - before, offered };
    };
    const drawnIn = async (scene: LuxeBoardScene, ms: number): Promise<number> => (await watch(scene, ms)).drawn;
    /**
     * Waits for the scene to come to rest (its intro played, its pieces in): at most one frame drawn in a window of at
     * least 10 offered, which is the once-a-second redraw at most. False if it never does: a board that draws every
     * frame forever.
     */
    const cameToRest = async (scene: LuxeBoardScene, withinMs = 30_000): Promise<boolean> => {
      const end = performance.now() + withinMs;
      while (performance.now() < end) {
        const w = await watch(scene, 400);
        if (w.offered >= 10 && w.drawn <= 1) return true;
      }
      return false;
    };
    const noMarks = { selected: null, hints: [], lastMove: null, check: null };
    /**
     * A new scene, once it has drawn its first frame (its shaders compile first: seconds, without a GPU) and come to
     * rest. Fails the spec if it never rests: a board that draws every frame forever.
     */
    const restingScene = async (): Promise<LuxeBoardScene> => {
      const scene = sceneIn('marble-gold');
      const end = performance.now() + 30_000;
      while (!(scene as unknown as { firstFrameDrawn: boolean }).firstFrameDrawn && performance.now() < end) await sleep(50);
      expect(drawn(scene)).withContext('the first frame is drawn').toBeGreaterThan(0);
      expect(await cameToRest(scene)).withContext('a board at rest still drew every frame').toBeTrue();
      return scene;
    };

    it('stops drawing once nothing moves, and draws again after each kind of change', async () => {
      needsWebGL();
      const scene = await restingScene();

      const changes: Array<[string, () => void]> = [
        ['a new size', () => scene.resize(330, 250)],
        ['another look', () => scene.setLook('classic-wood')],
        ['a last move marked', () => scene.setHighlights({ ...noMarks, lastMove: [{ row: 6, col: 4 }, { row: 4, col: 4 }] })],
        ['the board turned round', () => scene.setFlipped(true)],
      ];
      for (const [what, change] of changes) {
        expect(await cameToRest(scene)).withContext(`at rest before ${what}`).toBeTrue();
        change();
        expect(await drawnIn(scene, 200)).withContext(what).toBeGreaterThan(0);
      }
      scene.dispose();
    }, SLOW_SPEC_MS);

    it('draws nothing for a pointer that only passes over the board', async () => {
      needsWebGL();
      const scene = await restingScene();
      const canvas = canvases[canvases.length - 1];
      const passing = watch(scene, 400);
      for (let i = 0; i < 10; i++) {
        canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: 100 + i * 10, clientY: 120, bubbles: true }));
        await sleep(30);
      }
      // the once-a-second redraw may fall in the window
      expect((await passing).drawn).withContext('drawn while the pointer moved').toBeLessThanOrEqual(1);
      scene.dispose();
    }, SLOW_SPEC_MS);

    it('animates a move to its end, then rests', async () => {
      needsWebGL();
      const scene = await restingScene();
      const moved = initialSquares().map((row) => [...row]);
      moved[4][4] = moved[6][4]; // a pawn two squares on
      moved[6][4] = null;
      scene.setPosition(moved);
      // a hop of about half a second: every frame of it is drawn
      const hop = await watch(scene, 250);
      expect(hop.drawn).withContext(JSON.stringify(hop)).toBeGreaterThanOrEqual(hop.offered - 2);
      expect(hop.drawn).toBeGreaterThan(0);
      expect(await cameToRest(scene, 15_000)).withContext('rests after the move').toBeTrue();
      scene.dispose();
    }, SLOW_SPEC_MS);

    it('draws a selection coming in, then rests while the piece stays selected', async () => {
      needsWebGL();
      const scene = await restingScene();
      const marks = { ...noMarks, selected: { row: 6, col: 4 }, hints: [{ row: 5, col: 4 }, { row: 4, col: 4 }] };
      scene.setHighlights(marks);
      expect(await drawnIn(scene, 150)).withContext('the piece lifts, its markers come in').toBeGreaterThan(0);
      expect(await cameToRest(scene, 15_000)).withContext('rests while selected').toBeTrue();
      // the same marks again (the page sends them on every change of the game) bring nothing in again
      scene.setHighlights({ ...marks });
      expect(await cameToRest(scene, 15_000)).withContext('rests after the same marks').toBeTrue();
      scene.setHighlights(noMarks);
      expect(await drawnIn(scene, 150)).withContext('the piece is put down').toBeGreaterThan(0);
      expect(await cameToRest(scene, 15_000)).withContext('rests once deselected').toBeTrue();
      scene.dispose();
    }, SLOW_SPEC_MS);

    it('has the hint markers compiled with the rest, before any piece is selected', async () => {
      needsWebGL();
      const scene = await restingScene();
      const renderer = (scene as unknown as { renderer: THREE.WebGLRenderer }).renderer;
      const programs = renderer.info.programs?.length ?? 0;
      scene.setHighlights({ ...noMarks, selected: { row: 6, col: 4 }, hints: [{ row: 5, col: 4 }, { row: 1, col: 4 }] });
      await drawnIn(scene, 300);
      expect(renderer.info.programs?.length ?? 0).withContext('a shader compiled on the first selection').toBe(programs);
      scene.dispose();
    }, SLOW_SPEC_MS);
  });

  describe('bringing in the desk', () => {
    // what stands on the desk (lamp, books, mug, plant) comes from a fake loader the spec holds back; the desk and the
    // room behind it (bookcases, the opponent) arrive at once. The models are cached for the page's life: start and end with an empty cache, so that these
    // fakes reach no other spec
    beforeEach(forgetDeskModels);
    afterEach(forgetDeskModels);

    interface Held { geometry: THREE.BufferGeometry; release: () => void }
    let held: Held[];
    /** The desk and the room behind it: they come in with the board (see loadDesk) */
    const roomProps = DESK_PROPS.filter((p) => p.hangs || p.set);
    const withBoard = new Set<string>(roomProps.map((p) => p.url));

    const fakeModel = (): THREE.Group => {
      const group = new THREE.Group();
      group.add(new THREE.Mesh(new THREE.BoxGeometry(4, 2, 4), new THREE.MeshStandardMaterial()));
      return group;
    };

    beforeEach(() => {
      held = [];
      const props = new Set<string>(Object.values(DESK_PROP_URLS));
      const real = GLTFLoader.prototype.loadAsync;
      spyOn(GLTFLoader.prototype, 'loadAsync').and.callFake(function (this: GLTFLoader, url: string) {
        // the chess pieces load through GLTFLoader too: theirs are the real files, and nothing holds them back
        if (!props.has(url)) return real.call(this, url);
        const scene = fakeModel();
        if (withBoard.has(url)) return Promise.resolve({ scene } as any);
        return new Promise((resolve) => {
          const geometry = ((scene.children[0] as THREE.Mesh).geometry);
          held.push({ geometry, release: () => resolve({ scene } as any) });
        });
      });
    });

    const deskWith = (onDeskReady: () => void): LuxeBoardScene => {
      const canvas = document.createElement('canvas');
      canvas.style.cssText = 'width: 320px; height: 240px';
      document.body.appendChild(canvas);
      canvases.push(canvas);
      const scene = new LuxeBoardScene(canvas, { interactive: true, look: 'marble-gold', environment: 'desk', onDeskReady });
      scene.setPosition(initialSquares(), false);
      return scene;
    };
    /** Resolves once `test` holds, polling; false after `ms` */
    const until = async (test: () => boolean, ms = 30_000): Promise<boolean> => {
      const end = performance.now() + ms;
      while (performance.now() < end) {
        if (test()) return true;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      return test();
    };
    const propsOf = (scene: LuxeBoardScene) => (scene as unknown as { deskProps: THREE.Object3D[] }).deskProps;

    it('draws the desk and the room without waiting for what stands on the desk, which comes in once its shaders are ready', async () => {
      needsWebGL();
      let ready = false;
      const scene = deskWith(() => (ready = true));
      expect(await until(() => ready)).withContext('the desk is ready while the desk\'s props are still on their way').toBeTrue();
      expect(held.length).withContext('the desk\'s props were asked for').toBeGreaterThan(0);
      const deskOnly = propsOf(scene).length;
      expect(deskOnly).withContext('only the desk and the room are placed').toBe(roomProps.length);

      held.forEach((h) => h.release());
      expect(await until(() => propsOf(scene).length > deskOnly)).withContext('the props are placed').toBeTrue();
      const added = propsOf(scene).slice(deskOnly);
      expect(await until(() => added.every((o) => o.visible))).withContext('and shown, once compiled').toBeTrue();
      // they fade in through see-through copies of their materials: at the end, each is back in its own: opaque,
      // but for the shadows where they touch the desk, which are see-through and all there
      const meshes = (): THREE.Mesh[] => {
        const found: THREE.Mesh[] = [];
        added.forEach((o) => o.traverse((c) => { if ((c as THREE.Mesh).isMesh) found.push(c as THREE.Mesh); }));
        return found;
      };
      const faded = (): boolean => meshes().every((m) => {
        const mat = m.material as THREE.Material;
        return m.name === 'contact shadow' ? mat.opacity === 1 : !mat.transparent;
      });
      expect(await until(faded)).withContext('back in their own materials after the fade').toBeTrue();
      // a prop casts a shadow when it takes one (standOnBase); the fade held the casting back, and gives it back
      expect(meshes().some((m) => m.castShadow)).withContext('the desk\'s own props cast shadows').toBeTrue();
      expect(meshes().every((m) => m.castShadow === m.receiveShadow)).withContext('casting their shadows again').toBeTrue();
      scene.dispose();
    }, SLOW_SPEC_MS);

    it('frees the props that arrive after the scene is gone', async () => {
      needsWebGL();
      let ready = false;
      const scene = deskWith(() => (ready = true));
      expect(await until(() => ready)).toBeTrue();
      scene.dispose(); // the player left before the room came in
      const freed = held.map((h) => spyOn(h.geometry, 'dispose'));
      held.forEach((h) => h.release());
      expect(await until(() => freed.every((spy) => spy.calls.any()), 5_000)).withContext('every late prop is freed').toBeTrue();
      expect(propsOf(scene).length).withContext('and none is placed').toBe(0);
    }, SLOW_SPEC_MS);
  });

  it('can be disposed while its shaders are still compiling, and nothing fails afterwards', async () => {
    needsWebGL();
    const scene = sceneIn('marble-gold');
    scene.setLook('classic-wood');
    expect(() => scene.dispose()).not.toThrow();
    // the compile watcher wakes up after the scene is gone
    await new Promise((resolve) => setTimeout(resolve, 150));
  }, SLOW_SPEC_MS);
});
