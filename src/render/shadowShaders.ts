import * as THREE from 'three';

/**
 * What draws things into the shadow map: depth and nothing else. three.js has its own for this, but builds
 * a new version of them for every combination of lights, which these small ones don't need.
 */
const HEAD = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
in vec3 position;
`;

/** `transformed` holds the point; `move` may change it first. */
export function shadowMaterial(pars = '', move = '', uniforms: Record<string, THREE.IUniform> = {}): THREE.RawShaderMaterial {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms,
    vertexShader: `${HEAD}${pars}\nvoid main() {\n  vec3 transformed = position;\n  ${move}\n  gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);\n}`,
    fragmentShader: 'precision mediump float;\nout vec4 none;\nvoid main() { none = vec4(1.0); }',
  });
}

export const SHADOW_PLAIN = shadowMaterial();
export const SHADOW_INSTANCED = shadowMaterial('in mat4 instanceMatrix;', 'transformed = (instanceMatrix * vec4(transformed, 1.0)).xyz;');
