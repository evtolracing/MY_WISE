import { useAutoAnimate } from '@formkit/auto-animate/react'
import { Box } from '@mui/material'

/**
 * AnimatedList — wrap any list/children and every add/remove/reorder animates.
 * Usage: <AnimatedList>{items.map(...)}</AnimatedList>
 */
export function AnimatedList({ children, as = 'div', sx = {}, duration = 180, ...props }) {
  const [parent] = useAutoAnimate({ duration, easing: 'ease-out' })

  return (
    <Box ref={parent} component={as} sx={sx} {...props}>
      {children}
    </Box>
  )
}

/**
 * useAnimatedRef — use the auto-animate ref directly on any element.
 */
export function useAnimatedRef(options = {}) {
  const [parent] = useAutoAnimate({ duration: 200, easing: 'ease-out', ...options })
  return parent
}

export default AnimatedList
