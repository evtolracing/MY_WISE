import { useRef, useMemo } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Points, PointMaterial } from '@react-three/drei'
import * as THREE from 'three'
import { useSpring } from '@react-spring/web'
import { tokens } from '@/theme'

// ─── Particle field that breathes and responds to cursor ──────────────────────
function ParticleField({ count = 1800 }) {
  const mesh = useRef()
  const mouse = useRef([0, 0])
  const { size } = useThree()

  // Generate sphere-distributed particles
  const [positions, colors] = useMemo(() => {
    const pos = new Float32Array(count * 3)
    const col = new Float32Array(count * 3)

    // Gold color
    const gold = new THREE.Color(tokens.gold[400])
    // Sage color
    const sage = new THREE.Color(tokens.sage[400])
    // Ice color
    const ice  = new THREE.Color(tokens.ice[400])
    const palette = [gold, sage, ice]

    for (let i = 0; i < count; i++) {
      // Distribute in a wide shallow disc — feels like a starfield
      const radius = Math.random() * 14 + 1
      const theta  = Math.random() * Math.PI * 2
      const phi    = (Math.random() - 0.5) * 0.6 // keep it flat

      pos[i * 3]     = radius * Math.cos(theta)
      pos[i * 3 + 1] = radius * Math.sin(phi) * 3
      pos[i * 3 + 2] = radius * Math.sin(theta) * 0.8

      // Color: mostly muted, occasional accent
      const c = Math.random() < 0.12
        ? palette[Math.floor(Math.random() * palette.length)]
        : new THREE.Color(0.08, 0.10, 0.14)

      col[i * 3]     = c.r
      col[i * 3 + 1] = c.g
      col[i * 3 + 2] = c.b
    }
    return [pos, col]
  }, [count])

  useFrame((state) => {
    const t = state.clock.getElapsedTime()
    if (!mesh.current) return

    // Slow rotation
    mesh.current.rotation.y = t * 0.012
    mesh.current.rotation.x = Math.sin(t * 0.008) * 0.06

    // Subtle cursor influence
    const mx = (mouse.current[0] / size.width - 0.5) * 0.4
    const my = -(mouse.current[1] / size.height - 0.5) * 0.4
    mesh.current.rotation.z += (mx - mesh.current.rotation.z) * 0.015
    mesh.current.rotation.x += (my * 0.3 - mesh.current.rotation.x * 0.1) * 0.015
  })

  // Track mouse globally
  useMemo(() => {
    const onMove = (e) => { mouse.current = [e.clientX, e.clientY] }
    window.addEventListener('mousemove', onMove, { passive: true })
    return () => window.removeEventListener('mousemove', onMove)
  }, [])

  return (
    <Points ref={mesh} positions={positions} colors={colors} stride={3}>
      <PointMaterial
        vertexColors
        transparent
        size={0.028}
        sizeAttenuation
        depthWrite={false}
        opacity={0.75}
        blending={THREE.AdditiveBlending}
      />
    </Points>
  )
}

// ─── Floating geometric nodes — the "neural network" feel ────────────────────
function NeuralNodes({ count = 18 }) {
  const group = useRef()

  const nodes = useMemo(() => {
    return Array.from({ length: count }, (_, i) => ({
      position: [
        (Math.random() - 0.5) * 20,
        (Math.random() - 0.5) * 8,
        (Math.random() - 0.5) * 4 - 2,
      ],
      scale: Math.random() * 0.06 + 0.02,
      speed: Math.random() * 0.4 + 0.2,
      offset: Math.random() * Math.PI * 2,
      colorIdx: i % 3,
    }))
  }, [count])

  const colorMap = [
    new THREE.Color(tokens.gold[400]).multiplyScalar(0.6),
    new THREE.Color(tokens.sage[400]).multiplyScalar(0.5),
    new THREE.Color(tokens.ice[400]).multiplyScalar(0.5),
  ]

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime()
    if (!group.current) return
    group.current.children.forEach((mesh, i) => {
      const n = nodes[i]
      mesh.position.y = n.position[1] + Math.sin(t * n.speed + n.offset) * 0.3
      mesh.rotation.x = t * n.speed * 0.5
      mesh.rotation.z = t * n.speed * 0.3
    })
  })

  return (
    <group ref={group}>
      {nodes.map((node, i) => (
        <mesh key={i} position={node.position} scale={node.scale}>
          <octahedronGeometry args={[1, 0]} />
          <meshBasicMaterial
            color={colorMap[node.colorIdx]}
            transparent
            opacity={0.4}
            wireframe
          />
        </mesh>
      ))}
    </group>
  )
}

// ─── Exported canvas scene ────────────────────────────────────────────────────
export default function ParticleBackground({ style = {} }) {
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 0,
        pointerEvents: 'none',
        ...style,
      }}
    >
      <Canvas
        camera={{ position: [0, 0, 8], fov: 65 }}
        gl={{
          antialias: false,
          alpha: true,
          powerPreference: 'high-performance',
        }}
        dpr={[1, 1.5]}
        style={{ background: 'transparent' }}
      >
        <ParticleField count={2000} />
        <NeuralNodes count={20} />
      </Canvas>
    </div>
  )
}
