import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AssistantConversation, useAssistantConversation } from './AssistantConversation'

function Conversation() {
  return <AssistantConversation conversation={useAssistantConversation('community')} inputPlaceholder="Ask about travel" />
}

afterEach(() => vi.unstubAllGlobals())

it('shows a reply and forwards recent conversation to the signed-in assistant endpoint', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ answer: 'Try searching for West Lake.' }))
    .mockResolvedValueOnce(Response.json({ answer: 'Early mornings are quieter.' }))
  vi.stubGlobal('fetch', request)
  render(<Conversation />)
  const input = screen.getByRole('textbox', { name: 'Message' })
  fireEvent.change(input, { target: { value: 'Suggestions for Hangzhou?' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(await screen.findByText('Try searching for West Lake.')).toBeVisible()
  fireEvent.change(input, { target: { value: 'When should I go?' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(await screen.findByText('Early mornings are quieter.')).toBeVisible()
  const [url, options] = request.mock.calls[1]
  expect(url).toBe('/api/assistant/chat')
  expect(options.headers['X-Elsewhere-Request']).toBe('1')
  expect(JSON.parse(options.body)).toEqual({
    scope: 'community', messages: [
      { role: 'user', content: 'Suggestions for Hangzhou?' },
      { role: 'assistant', content: 'Try searching for West Lake.' },
      { role: 'user', content: 'When should I go?' },
    ],
  })
})

it('restores the question after a provider failure', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ message: 'Try again shortly.' }, { status: 503 })))
  render(<Conversation />)
  const input = screen.getByRole('textbox', { name: 'Message' })
  fireEvent.change(input, { target: { value: 'Where can I walk?' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Try again shortly.')
  await waitFor(() => expect(input).toHaveValue('Where can I walk?'))
  expect(screen.getByRole('log')).toBeEmptyDOMElement()
})
