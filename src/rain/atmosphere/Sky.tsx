import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { BackSide, Mesh, ShaderMaterial } from 'three';
import { skyUniforms } from './skyState';
import { SKY_GLSL } from './skyGlsl';

/** The dome: afterglow in the west, clouds, stars and the moon in the east. */
export function Sky() {
  const mesh = useRef<Mesh>(null);
  const material = useMemo(
    () =>
      new ShaderMaterial({
        uniforms: skyUniforms,
        side: BackSide,
        depthWrite: false,
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          ${SKY_GLSL}
          varying vec3 vDir;
          void main() {
            vec3 dir = normalize(vDir);
            gl_FragColor = vec4(skyColor(dir, 1.0), 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      }),
    []
  );
  useEffect(() => () => material.dispose(), [material]);
  // The dome stays centred on the camera, so the horizon never gets closer.
  useFrame(({ camera }, dt) => {
    skyUniforms.uClock.value += dt;
    mesh.current?.position.copy(camera.position);
  });
  return (
    <mesh ref={mesh} material={material} renderOrder={-1} frustumCulled={false}>
      <sphereGeometry args={[1500, 48, 24]} />
    </mesh>
  );
}
