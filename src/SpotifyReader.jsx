import { useState, useEffect, useRef } from 'react'

const CLIENT_ID = import.meta.env.VITE_SPOTIFY_CLIENT_ID
const SCOPES = 'user-read-currently-playing user-read-playback-state'

function getRedirectUri() {
  return window.location.origin + '/'
}

async function generateVerifier() {
  const array = new Uint8Array(32)
  crypto.getRandomValues(array)
  return btoa(String.fromCharCode(...array)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}

async function generateChallenge(verifier) {
  const data = new TextEncoder().encode(verifier)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}

async function fetchToken(params) {
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  })
  return res.json()
}

export default function SpotifyReader() {
  const [token, setToken] = useState(() => localStorage.getItem('spotify_token'))
  const [enabled, setEnabled] = useState(() => localStorage.getItem('spotify_enabled') === 'true')
  const [track, setTrack] = useState(null)
  const lastTrackId = useRef(null)

  // Handle OAuth callback: exchange code for token
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get('code')
    const verifier = localStorage.getItem('spotify_verifier')
    if (!code || !verifier || token) return

    fetchToken({
      client_id: CLIENT_ID,
      grant_type: 'authorization_code',
      code,
      redirect_uri: getRedirectUri(),
      code_verifier: verifier,
    }).then(data => {
      if (!data.access_token) return
      localStorage.setItem('spotify_token', data.access_token)
      localStorage.setItem('spotify_expires_at', String(Date.now() + data.expires_in * 1000))
      if (data.refresh_token) localStorage.setItem('spotify_refresh_token', data.refresh_token)
      localStorage.removeItem('spotify_verifier')
      setToken(data.access_token)
      window.history.replaceState({}, '', window.location.pathname)
    })
  }, [])

  const refreshAccessToken = async () => {
    const refresh = localStorage.getItem('spotify_refresh_token')
    if (!refresh) { disconnect(); return null }
    const data = await fetchToken({
      client_id: CLIENT_ID,
      grant_type: 'refresh_token',
      refresh_token: refresh,
    })
    if (!data.access_token) { disconnect(); return null }
    localStorage.setItem('spotify_token', data.access_token)
    localStorage.setItem('spotify_expires_at', String(Date.now() + data.expires_in * 1000))
    if (data.refresh_token) localStorage.setItem('spotify_refresh_token', data.refresh_token)
    setToken(data.access_token)
    return data.access_token
  }

  // Poll currently playing every 5 seconds
  useEffect(() => {
    if (!token || !enabled) return

    const poll = async () => {
      let currentToken = token
      const expiresAt = Number(localStorage.getItem('spotify_expires_at'))
      if (expiresAt && Date.now() > expiresAt - 60_000) {
        currentToken = await refreshAccessToken()
        if (!currentToken) return
      }

      const res = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
        headers: { Authorization: `Bearer ${currentToken}` },
      })

      if (res.status === 204) return  // Niets speelt
      if (res.status === 401) { await refreshAccessToken(); return }

      const data = await res.json().catch(() => null)
      if (!data?.item || !data.is_playing) return

      const id = data.item.id
      if (id === lastTrackId.current) return

      lastTrackId.current = id
      const title = data.item.name
      const artist = data.item.artists.map(a => a.name).join(', ')
      setTrack({ title, artist })

      speechSynthesis.cancel()
      const utt = new SpeechSynthesisUtterance(`${title} van ${artist}`)
      utt.lang = 'nl-NL'
      speechSynthesis.speak(utt)
    }

    poll()
    const id = setInterval(poll, 5000)
    return () => clearInterval(id)
  }, [token, enabled])

  const handleConnect = async () => {
    const verifier = await generateVerifier()
    const challenge = await generateChallenge(verifier)
    localStorage.setItem('spotify_verifier', verifier)
    const params = new URLSearchParams({
      client_id: CLIENT_ID,
      response_type: 'code',
      redirect_uri: getRedirectUri(),
      scope: SCOPES,
      code_challenge_method: 'S256',
      code_challenge: challenge,
    })
    window.location.href = `https://accounts.spotify.com/authorize?${params}`
  }

  const disconnect = () => {
    localStorage.removeItem('spotify_token')
    localStorage.removeItem('spotify_refresh_token')
    localStorage.removeItem('spotify_expires_at')
    setToken(null)
    setTrack(null)
    lastTrackId.current = null
    speechSynthesis.cancel()
  }

  const toggleEnabled = () => {
    const next = !enabled
    setEnabled(next)
    localStorage.setItem('spotify_enabled', String(next))
    if (!next) { speechSynthesis.cancel(); setTrack(null); lastTrackId.current = null }
  }

  if (!CLIENT_ID) return null

  if (!token) {
    return (
      <button className="btn-spotify-connect" onClick={handleConnect}>
        SPOTIFY VERBINDEN
      </button>
    )
  }

  return (
    <div className="spotify-reader">
      <div className="spotify-controls">
        <button
          className={`btn-spotify-toggle ${enabled ? 'btn-spotify-toggle--on' : ''}`}
          onClick={toggleEnabled}
          title={enabled ? 'Voorlezen uitschakelen' : 'Voorlezen inschakelen'}
        >
          {enabled ? 'VOORLEZEN AAN' : 'VOORLEZEN UIT'}
        </button>
        <button className="btn-spotify-disconnect" onClick={disconnect} title="Spotify ontkoppelen">
          ×
        </button>
      </div>
      {track && enabled && (
        <div className="spotify-track">
          <span className="spotify-track-title">{track.title}</span>
          <span className="spotify-track-sep"> – </span>
          <span className="spotify-track-artist">{track.artist}</span>
        </div>
      )}
    </div>
  )
}
