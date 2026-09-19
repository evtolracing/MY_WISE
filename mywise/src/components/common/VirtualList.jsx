import { VList } from 'virtua'
import { Box } from '@mui/material'

/**
 * VirtualList — drop-in replacement for any long list.
 * Renders only visible items, handles 100k+ entries.
 *
 * Usage:
 *   <VirtualList items={tasks} height={600} itemSize={56}>
 *     {(item) => <TaskRow task={item} />}
 *   </VirtualList>
 */
export function VirtualList({
  items,
  children: renderItem,
  height = 500,
  itemSize: _itemSize,
  overscan = 8,
  sx = {},
}) {
  return (
    <Box sx={{ height, overflow: 'hidden', ...sx }}>
      <VList
        style={{ height: '100%' }}
        overscan={overscan}
      >
        {items.map((item, i) => (
          <div key={item.id ?? i}>
            {renderItem(item, i)}
          </div>
        ))}
      </VList>
    </Box>
  )
}

export default VirtualList
