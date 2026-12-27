import { useState } from 'preact/hooks'
import { supabase } from '../lib/supabase.ts'

const linkError = new URLSearchParams(location.hash.replace(/^#\/?/, '')).get('error_description')

export function Login() {
  const [email, setEmail] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle')
  const [error, setError] = useState(linkError ? 'Ссылка устарела или уже использована. Запроси новую.' : '')
  return (
    <form class="login" onSubmit={async (e) => {
      e.preventDefault()
      setState('sending'); setError('')
      const { error } = await supabase.auth.signInWithOtp({
        email: email.trim(), options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname },
      })
      if (!error) return setState('sent')
      setState('idle')
      setError(error.status === 429 ? 'Слишком много писем подряд. Подожди и попробуй ещё раз.'
        : /signup|not allowed|not found/i.test(error.message) ? 'Для этой почты доступа нет.' : `Письмо не ушло: ${error.message}`)
    }}>
      <img src="./icon.png" alt="" width="88" height="88" />
      <h1>Контент Cluppi</h1>
      {state === 'sent'
        ? <><p>Письмо со ссылкой для входа отправлено на {email.trim()}. Открой его на этом устройстве.</p>
            <button type="button" onClick={() => setState('idle')}>Другая почта</button></>
        : <><label>Почта<input type="email" required autocomplete="email" value={email} onInput={(e) => setEmail(e.currentTarget.value)} /></label>
            <button class="primary" disabled={state === 'sending'}>{state === 'sending' ? 'Отправляю…' : 'Прислать ссылку для входа'}</button></>}
      {error && <p class="error" role="alert">{error}</p>}
    </form>
  )
}
