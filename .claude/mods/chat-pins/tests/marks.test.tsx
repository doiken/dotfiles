import { expect, test } from 'claude-code/testing'

const TEXT = ['Run the build:', '', '```sh', 'npm run build', 'npm test', '```', '', 'Then stop.', '', '- first item', '- second item'].join('\n')

// A themed renderer beneath: the reply framed, each block its own Box, code
// rows split into colored tokens
test('a fenced block gets its own keyed wrap and a pin mark, on the terminal', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    return (
      <Box borderStyle="round" flexDirection="column">
        <Box key="b0">
          <Text>Run the build:</Text>
        </Box>
        <Box key="b1" borderStyle="round" flexDirection="column" alignSelf="flex-start">
          <Text dimColor>sh</Text>
          <Text>
            <Text color="green">npm</Text>
            <Text> run build</Text>
          </Text>
          <Text>npm test</Text>
        </Box>
        <Box key="b2">
          <Text>Then stop.</Text>
        </Box>
        <Box key="b3" flexDirection="column" alignSelf="flex-start">
          <Box justifyContent="flex-end">
            <Button key="copy3" plain dimColor label="⧉ copy" onPress={() => undefined} />
          </Box>
          <Box flexDirection="column">
            <Text>• first item</Text>
            <Text>• second item</Text>
          </Box>
        </Box>
      </Box>
    )
  })

  const ui = await $.ui.mount({
    plugin: 'chat-pins',
    surface: 'terminal',
    component: 'AssistantMessage',
    requestId: 'r1',
    props: { text: TEXT, isFirstOfReply: true },
  })

  expect(await ui.find({ type: 'Box', key: 'block:r1:0' })).toBeDefined()
  expect((await ui.find({ type: 'Button', key: 'blockmark:r1#0' }))?.props.label).toBe('+')
  // The row mark is still there
  expect(await ui.find({ type: 'Button', key: 'mark:r1' })).toBeDefined()
  // The wrap holds the code rows and nothing beside them
  const wrap = await ui.find({ key: 'block:r1:0' })
  // A content-sized block keeps its size: the wrap takes its alignment
  expect(wrap?.props.alignSelf).toBe('flex-start')
  expect(wrap?.text).toContain('npm test')
  expect(wrap?.text).not.toContain('Then stop')
  // The list gets its own wrap, and its mark is laid before its copy label
  const list = await ui.find({ type: 'Box', key: 'block:r1:list:0' })
  expect(list?.text).toContain('second item')
  expect(list?.text).not.toContain('Then stop')
  expect((await ui.find({ type: 'Button', key: 'blockmark:r1#list0' }))?.props.label).toBe('+')
  // ... in a row of its own with the label (another plugin's Button) after it
  const labelRows = (await ui.findAll({ type: 'Box' })).filter(one => /\+\s*⧉ copy$/.test(one.text))
  expect(labelRows.length).toBeGreaterThan(0)
  const own = labelRows[labelRows.length - 1]!
  expect(own.children.length).toBe(2)
  expect(own.props.columnGap).toBe(1)
  await ui.unmount()
})

test('a reply with no fence is drawn as it came', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>plain words</Text>
  })
  const ui = await $.ui.mount({
    plugin: 'chat-pins',
    surface: 'terminal',
    component: 'AssistantMessage',
    requestId: 'r2',
    props: { text: 'plain words', isFirstOfReply: false },
  })
  expect(await ui.find({ type: 'Button', key: /^blockmark/.source })).toBeUndefined()
  expect((await ui.find({ type: 'Text', text: /plain/ }))?.text).toBe('plain words')
  await ui.unmount()
})
