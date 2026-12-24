import type { Bounds } from './structure';

type Vector = [x: number, y: number, z: number];

const FIELD_OF_VIEW = (60 * Math.PI) / 180;
/** Width of the game's picture for its height. */
const GAME_ASPECT = 163 / 153;
const CLOSEST = 3;
const FARTHEST = 999;
const STEEPEST = 89.9;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

function cross(a: Vector, b: Vector): Vector {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize([x, y, z]: Vector): Vector {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
}

/** The game's camera: it circles a point and looks at it. */
export class OrbitCamera {
  /** Degrees around the vertical axis, and above the horizon. */
  turn = 50;
  tilt = 20;
  distance = 10;
  target: Vector = [0, 0, 0];

  /** The view the tab opens with. A picture narrower than the game's steps back. */
  reset(bounds: Bounds, aspect = GAME_ASPECT): void {
    const size = bounds.max.map((value, axis) => value - bounds.min[axis]! + 1);
    const largest = Math.max(...size);
    this.turn = 50;
    this.tilt = 20;
    this.distance = Math.max(
      CLOSEST,
      ((3.5 * Math.sqrt(largest) * (1 + Math.log10(largest))) / 1.5) *
        Math.max(1, GAME_ASPECT / aspect),
    );
    this.target = bounds.min.map((value, axis) => value + size[axis]! / 2) as Vector;
  }

  rotate(turn: number, tilt: number): void {
    this.turn = (((this.turn + turn) % 360) + 360) % 360;
    this.tilt = Math.min(STEEPEST, Math.max(-STEEPEST, this.tilt + tilt));
  }

  zoom(factor: number): void {
    this.distance = Math.min(FARTHEST, Math.max(CLOSEST, this.distance * factor));
  }

  /** Moves the view so that what is under the pointer stays there. */
  pan(x: number, y: number, height: number): void {
    const { right, up } = this.axes();
    const scale = (2 * this.distance * Math.tan(FIELD_OF_VIEW / 2)) / height;
    this.target = this.target.map(
      (value, axis) => value + (-x * right[axis]! + y * up[axis]!) * scale,
    ) as Vector;
  }

  /** From the target to the eye. */
  private outward(): Vector {
    const turn = radians(this.turn);
    const tilt = radians(this.tilt);
    return [Math.cos(turn) * Math.cos(tilt), Math.sin(tilt), Math.sin(turn) * Math.cos(tilt)];
  }

  get eye(): Vector {
    const outward = this.outward();
    return this.target.map((value, axis) => value + outward[axis]! * this.distance) as Vector;
  }

  private axes(): { right: Vector; up: Vector; forward: Vector } {
    const forward = this.outward().map((value) => -value) as Vector;
    const right = normalize(cross(forward, [0, 1, 0]));
    return { right, up: cross(right, forward), forward };
  }

  /** Direction of the ray through a point of the picture, from its top left corner. */
  ray(x: number, y: number, width: number, height: number): Vector {
    const { right, up, forward } = this.axes();
    const reach = Math.tan(FIELD_OF_VIEW / 2);
    const across = ((2 * x) / width - 1) * reach * (width / height);
    const above = (1 - (2 * y) / height) * reach;
    return normalize(
      forward.map((value, axis) => value + right[axis]! * across + up[axis]! * above) as Vector,
    );
  }

  /** Column-major projection and view in one matrix. The blocks reach `radius` from `center`. */
  matrix(aspect: number, center: readonly number[], radius: number): Float32Array {
    const { right, up, forward } = this.axes();
    const eye = this.eye;
    const dot = (axis: Vector) => -(axis[0] * eye[0] + axis[1] * eye[1] + axis[2] * eye[2]);
    // Planes close to the blocks keep the depth of large structures exact.
    const middle = forward.reduce(
      (sum, value, axis) => sum + value * (center[axis]! - eye[axis]!),
      0,
    );
    const near = Math.max(0.1, middle - radius);
    const far = Math.max(near + 1, middle + radius);
    const scale = 1 / Math.tan(FIELD_OF_VIEW / 2);
    const depth = (far + near) / (near - far);
    const shift = (2 * far * near) / (near - far);
    const rows = [
      [...right.map((value) => (value * scale) / aspect), (dot(right) * scale) / aspect],
      [...up.map((value) => value * scale), dot(up) * scale],
      [...forward.map((value) => -value * depth), -dot(forward) * depth + shift],
      [...forward, dot(forward)],
    ];
    return Float32Array.from({ length: 16 }, (_, index) => rows[index % 4]![index >> 2]!);
  }
}
