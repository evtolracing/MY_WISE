// The small renderer WISE's replies are drawn with.
//
// It lived inside MessageBubble and had an off-by-one-character bug that
// nobody had written a test for: on `**bold**` the bold pattern and the
// italic pattern BOTH match at index 0, and the tie-break used a strict `<`,
// so the reduce kept the LATER candidate — italic, capturing `*bold` — and
// rendered `*bold` in italics followed by a stray asterisk. The model bolds
// something in nearly every reply, so it was visible on the first question
// anyone asked, in both the chat page and the header bar.
//
// A renderer nobody tests is a renderer that quietly mangles text.

import { describe, it, expect } from 'vitest'
import { renderInline, renderMarkdown } from '../markdown'

/** The text a React element tree ends up showing, ignoring the markup. */
function text(node) {
  if (node == null || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  return text(node.props?.children)
}

/** Every element in the tree whose rendered component is `component`. */
function elementsOf(node, component) {
  const found = []
  const walk = (n) => {
    if (n == null || typeof n !== 'object') return
    if (Array.isArray(n)) { n.forEach(walk); return }
    if (n.props?.component === component) found.push(n)
    walk(n.props?.children)
  }
  walk(node)
  return found
}

describe('inline emphasis', () => {
  it('renders bold as bold, not as italic with a loose asterisk', () => {
    // The regression.
    const out = renderInline('**bold**')
    expect(text(out)).toBe('bold')
    expect(elementsOf(out, 'strong')).toHaveLength(1)
    expect(elementsOf(out, 'em'), 'bold must not be mistaken for italic').toHaveLength(0)
  })

  it('handles the mixed line the model actually writes', () => {
    const out = renderInline('**Today:** 3 tasks and *one* event.')
    expect(text(out)).toBe('Today: 3 tasks and one event.')
    expect(elementsOf(out, 'strong')).toHaveLength(1)
    expect(elementsOf(out, 'em')).toHaveLength(1)
  })

  it('still renders plain italic', () => {
    const out = renderInline('*quietly*')
    expect(text(out)).toBe('quietly')
    expect(elementsOf(out, 'em')).toHaveLength(1)
  })

  it('renders inline code', () => {
    const out = renderInline('call `create_task` for that')
    expect(text(out)).toBe('call create_task for that')
    expect(elementsOf(out, 'code')).toHaveLength(1)
  })

  it('returns a bare string when there is no formatting', () => {
    // The common case, and it should not allocate an array React has to key.
    expect(renderInline('just words')).toBe('just words')
  })

  it('keeps an unmatched marker as a literal', () => {
    expect(text(renderInline('2 * 3 = 6'))).toBe('2 * 3 = 6')
    expect(text(renderInline('**unclosed'))).toBe('**unclosed')
  })

  it('handles two bold runs on one line', () => {
    const out = renderInline('**one** and **two**')
    expect(text(out)).toBe('one and two')
    expect(elementsOf(out, 'strong')).toHaveLength(2)
  })
})

describe('blocks', () => {
  it('renders a bulleted list as a list', () => {
    const out = renderMarkdown('- first\n- second')
    expect(elementsOf(out, 'ul')).toHaveLength(1)
    expect(text(out)).toContain('first')
    expect(text(out)).toContain('second')
  })

  it('renders a numbered list and drops the literal numbers', () => {
    const out = renderMarkdown('1. first\n2. second')
    expect(elementsOf(out, 'ol')).toHaveLength(1)
    expect(text(out)).not.toContain('1.')
  })

  it('keeps emphasis inside a list item', () => {
    const out = renderMarkdown('- **Ship the beta** by Friday')
    expect(text(out)).toContain('Ship the beta')
    expect(elementsOf(out, 'strong')).toHaveLength(1)
  })

  it('renders a fenced code block without the fences', () => {
    const out = renderMarkdown('```\nsome code\n```')
    expect(text(out)).toContain('some code')
    expect(text(out)).not.toContain('```')
  })

  it('renders an unterminated fence mid-stream', () => {
    // The reply arrives a token at a time and can end anywhere.
    const out = renderMarkdown('```\nhalf a co')
    expect(text(out)).toContain('half a co')
  })

  it('renders headings', () => {
    expect(text(renderMarkdown('## Today'))).toContain('Today')
    expect(text(renderMarkdown('### Later'))).toContain('Later')
  })

  it('returns nothing for nothing', () => {
    expect(renderMarkdown('')).toBeNull()
    expect(renderMarkdown(undefined)).toBeNull()
  })

  it('never throws on whatever a model emits', () => {
    const awkward = [
      '***', '---', '- ', '1. ', '`', '**', '|a|b|', '\n\n\n',
      '# '.repeat(50), '- item\n1. item\n- item',
    ]
    for (const input of awkward) {
      expect(() => renderMarkdown(input), JSON.stringify(input)).not.toThrow()
    }
  })
})

describe('compact mode', () => {
  it('produces the same text as the full renderer', () => {
    const source = '## Today\n\n- **one**\n- two\n\nAnd a line.'
    expect(text(renderMarkdown(source, { compact: true }))).toBe(text(renderMarkdown(source)))
  })
})
