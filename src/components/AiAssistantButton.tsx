import './ai-assistant-button.css'

export function AiAssistantButton({ onClick }: { onClick?: () => void }) {
  return (
    <button type="button" className="ai-assistant-button" onClick={onClick}
      title={onClick ? undefined : 'AI assistant requires a backend connection'} disabled={!onClick}>
      AI assistant
    </button>
  )
}
