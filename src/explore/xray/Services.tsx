"use client";

import { memo, useLayoutEffect, useMemo, useRef } from "react";
import { Matrix4, Object3D, Vector3, type InstancedMesh } from "three";
import { readXrayServices, type VisitBuilding, type XrayService, type XrayLayer } from "@hearth/scene";

interface Batch {
  color: string;
  rectangular: boolean;
  matrices: Matrix4[];
}

function serviceBatches(services: readonly XrayService[]) {
  const batches = new Map<string, Batch>();
  const transform = new Object3D();
  const up = new Vector3(0, 1, 0);
  for (const service of services) {
    const rectangular = service.height > 0;
    const key = `${service.color}/${rectangular ? "duct" : "pipe"}`;
    let batch = batches.get(key);
    if (!batch) {
      batch = { color: service.color, rectangular, matrices: [] };
      batches.set(key, batch);
    }
    for (let i = 1; i < service.points.length; i++) {
      const from = new Vector3(...service.points[i - 1]!);
      const to = new Vector3(...service.points[i]!);
      const direction = to.clone().sub(from);
      const length = direction.length();
      if (length < 1e-8) continue;
      const longitudinal = direction.normalize();
      if (rectangular && Math.abs(longitudinal.y) < .99999) {
        const transverse = longitudinal.clone().cross(up).normalize();
        const sectionUp = transverse.clone().cross(longitudinal);
        transform.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(transverse, longitudinal, sectionUp));
      } else {
        transform.quaternion.setFromUnitVectors(up, longitudinal);
      }
      transform.position.copy(from).add(to).multiplyScalar(.5);
      transform.scale.set(service.width, length, rectangular ? service.height : service.width);
      transform.updateMatrix();
      batch.matrices.push(transform.matrix.clone());
    }
  }
  return [...batches].filter(([, batch]) => batch.matrices.length > 0);
}

function ServiceBatch({ matrices, color, rectangular }: Batch) {
  const mesh = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    const instances = mesh.current;
    if (!instances) return;
    matrices.forEach((matrix, index) => instances.setMatrixAt(index, matrix));
    instances.instanceMatrix.needsUpdate = true;
    instances.computeBoundingSphere();
  }, [matrices]);
  return <instancedMesh ref={mesh} args={[undefined, undefined, matrices.length]} raycast={() => undefined}>
    {rectangular ? <boxGeometry args={[1, 1, 1]} /> : <cylinderGeometry args={[.5, .5, 1, 8]} />}
    <meshBasicMaterial color={color} />
  </instancedMesh>;
}

export const Services = memo(function Services({ visit, levelIds, layers, focusIds }: {
  visit: VisitBuilding;
  levelIds: readonly string[];
  layers: readonly XrayLayer[];
  focusIds?: readonly string[];
}) {
  const batches = useMemo(() => serviceBatches(readXrayServices(visit, { levelIds, layers, focusIds })), [visit, levelIds, layers, focusIds]);
  return <group>{batches.map(([key, batch]) => <ServiceBatch key={key} {...batch} />)}</group>;
});
