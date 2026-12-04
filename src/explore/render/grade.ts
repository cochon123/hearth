import { BlendFunction, Effect } from "postprocessing";
import { Uniform, Vector3 } from "three";
import { LOOK } from "./look";

/**
 * The photographic finish after tone mapping: AgX keeps highlights calm but
 * leaves the picture flat and grey, so this restores a gentle filmic contrast
 * and colour, warms the light, cools the shade, and adds a fine grain that
 * hides banding on smooth painted walls. Works in display (gamma) space.
 */
const fragmentShader = /* glsl */`
uniform float contrast;
uniform float saturation;
uniform float vibrance;
uniform vec3 shadowTint;
uniform vec3 highlightTint;
uniform float lift;
uniform float grain;
uniform vec3 balance;

float gradeHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * 0.1031 );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}

void mainImage( const in vec4 inputColor, const in vec2 uv, out vec4 outputColor ) {
	vec3 g = pow( clamp( inputColor.rgb * balance, 0.0, 1.0 ), vec3( 1.0 / 2.2 ) );
	float luma = dot( g, vec3( 0.2126, 0.7152, 0.0722 ) );
	// Vibrance lifts muted colours more than ones that are already rich.
	float chroma = max( g.r, max( g.g, g.b ) ) - min( g.r, min( g.g, g.b ) );
	g = mix( vec3( luma ), g, saturation + vibrance * ( 1.0 - chroma ) );
	g = clamp( g, 0.0, 1.0 );
	g = mix( g, g * g * ( 3.0 - 2.0 * g ), contrast );
	luma = dot( g, vec3( 0.2126, 0.7152, 0.0722 ) );
	g *= mix( shadowTint, highlightTint, smoothstep( 0.05, 0.85, luma ) );
	g = lift + ( 1.0 - lift ) * g;
	g += ( gradeHash( uv * resolution ) - 0.5 ) * grain;
	outputColor = vec4( pow( max( g, 0.0 ), vec3( 2.2 ) ), inputColor.a );
}
`;

/** White-balance gains for the room in view, written by the renderer each frame. */
export const gradeBalance = new Vector3(1, 1, 1);

export class GradeEffect extends Effect {
  constructor() {
    const grade = LOOK.grade;
    super("GradeEffect", fragmentShader, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, Uniform>([
        ["contrast", new Uniform(grade.contrast)],
        ["saturation", new Uniform(grade.saturation)],
        ["vibrance", new Uniform(grade.vibrance)],
        ["shadowTint", new Uniform(new Vector3(...grade.shadowTint))],
        ["highlightTint", new Uniform(new Vector3(...grade.highlightTint))],
        ["lift", new Uniform(grade.lift)],
        ["grain", new Uniform(grade.grain)],
        ["balance", new Uniform(gradeBalance)],
      ]),
    });
  }
}
