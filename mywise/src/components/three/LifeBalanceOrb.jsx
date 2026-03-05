import { useRef, useMemo } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { OrbitControls, Text, Sphere } from '@react-three/drei'
import * as THREE from 'three'
import { tokens } from '@/theme'

const AREA_COLORS = [
  tokens.gold[400],
  tokens.sage[400],
  tokens.ice[400],
  tokens.status.warning,
  tokens.status.error,
  '#9B8EFF',
]

function LifeOrb({ data }) {
  const groupRef = useRef()
  const coreRef  = useRef()

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime()
    if (groupRef.current) {
      groupRef.current.rotation.y = t * 0.25
    }
    if (coreRef.current) {
      const pulse = 0.95 + Math.sin(t * 1.2) * 0.05
      coreRef.current.scale.setScalar(pulse)
    }
  })

  const spikes = useMemo(() => {
    return data.map((item, i) => {
      const phi   = (i / data.length) * Math.PI * 2
      const theta = Math.PI / 2 + Math.sin(i * 1.3) * 0.5
      const len   = (item.value / 100) * 2.2 + 0.3

      const dir = new THREE.Vector3(
        Math.sin(theta) * Math.cos(phi),
        Math.cos(theta),
        Math.sin(theta) * Math.sin(phi),
      )
      const mid = dir.clone().multiplyScalar(len / 2)
      const rot = new THREE.Euler().setFromQuaternion(
        new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          dir
        )
      )

      return { item, len, mid, rot, phi, color: AREA_COLORS[i] }
    })
  }, [data])

  return (
    <group ref={groupRef}>
      {/* Core sphere */}
      <mesh ref={coreRef}>
        <sphereGeometry args={[0.55, 32, 32]} />
        <meshBasicMaterial
          color={tokens.gold[400]}
          transparent
          opacity={0.08}
          wireframe={false}
        />
      </mesh>
      {/* Core wireframe */}
      <mesh>
        <sphereGeometry args={[0.56, 16, 16]} />
        <meshBasicMaterial
          color={tokens.gold[500]}
          transparent
          opacity={0.15}
          wireframe
        />
      </mesh>

      {/* Spikes for each life area */}
      {spikes.map(({ item, len, mid, rot, color }, i) => (
        <group key={i}>
          {/* Spike cylinder */}
          <mesh position={mid.toArray()} rotation={rot}>
            <cylinderGeometry args={[0.012, 0.022, len, 6]} />
            <meshBasicMaterial color={color} transparent opacity={0.7} />
          </mesh>

          {/* Tip orb */}
          <mesh
            position={[
              mid.x * 2 * (len / (len / 2)),
              mid.y * 2 * (len / (len / 2)),
              mid.z * 2 * (len / (len / 2)),
            ]}
          >
            <sphereGeometry args={[0.06 + (item.value / 100) * 0.06, 12, 12]} />
            <meshBasicMaterial color={color} transparent opacity={0.9} />
          </mesh>
        </group>
      ))}
    </group>
  )
}

export default function LifeBalanceOrb({ data, height = 240 }) {
  return (
    <div style={{ width: '100%', height }}>
      <Canvas
        camera={{ position: [0, 0, 5.5], fov: 42 }}
        gl={{ antialias: true, alpha: true }}
        dpr={[1, 2]}
        style={{ background: 'transparent' }}
      >
        <ambientLight intensity={0.5} />
        <LifeOrb data={data} />
        <OrbitControls
          enableZoom={false}
          enablePan={false}
          autoRotate={false}
          minPolarAngle={Math.PI / 4}
          maxPolarAngle={Math.PI * 0.75}
        />
      </Canvas>
    </div>
  )
}
