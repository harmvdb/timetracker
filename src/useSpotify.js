import { useState, useEffect, useRef, useCallback } from 'react'

const CLIENT_ID = import.meta.env.VITE_SPOTIFY_CLIENT_ID
const REDIRECT_URI = window.location.origin
const SCOPE = 'user-read-currently-playing'
const POLL_INTERVAL = 8000

const LS = {
  ACCESS_TOKEN:  'spotify_access_token',
  REFRESH_TOKEN: 'spotify_refresh_token',
  EXPIRES_AT:    'spotify_expires_at',
  PKCE_VERIFIER: 'spotify_pkce_verifier',
  OAUTH_STATE:   'spotify_oauth_state',
}

function base64url(buffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}

async function generatePKCE() {
  const verifier  = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const challenge = base64url(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  )
  return { verifier, challenge }
}

function getStoredTokens() {
  return {
    accessToken:  localStorage.getItem(LS.ACCESS_TOKEN),
    refreshToken: localStorage.getItem(LS.REFRESH_TOKEN),
    expiresAt:    Number(localStorage.getItem(LS.EXPIRES_AT)) || 0,
  }
}

function saveTokens({ access_token, refresh_token, expires_in }) {
  localStorage.setItem(LS.ACCESS_TOKEN, access_token)
  if (refresh_token) localStorage.setItem(LS.REFRESH_TOKEN, refresh_token)
  localStorage.setItem(LS.EXPIRES_AT, String(Date.now() + expires_in * 1000))
}

function clearTokens() {
  Object.values(LS).forEach(k => localStorage.removeItem(k))
}

function announceTrack(title, artist) {
  if (!window.speechSynthesis) return
  const u = new SpeechSynthesisUtterance(`Nu speelt: ${title} van ${artist}`)
  u.lang  = 'nl-NL'
  u.rate  = 0.95
  window.speechSynthesis.cancel()
  window.speechSynthesis.speak(u)
}

export default function useSpotify() {
  const [isConnected, setIsConnected] = useState(false)
  const [isPlaying,   setIsPlaying]   = useState(false)
  const [currentTrack, setCurrentTrack] = useState(null)
  const lastTrackId   = useRef(null)
  const ttsUnlocked   = useRef(false)

  const refreshAccessToken = useCallback(async () => {
    const { refreshToken } = getStoredTokens()
    if (!refreshToken) { setIsConnected(false); return false }
    try {
      const res = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type:    'refresh_token',
          refresh_token: refreshToken,
          client_id:     CLIENT_ID,
        }),
      })
      if (!res.ok) { setIsConnected(false); return false }
      saveTokens(await res.json())
      return true
    } catch {
      setIsConnected(false)
      return false
    }
  }, [])

  const fetchCurrentlyPlaying = useCallback(async () => {
    if (document.hidden) return
    let { accessToken, expiresAt } = getStoredTokens()
    if (!accessToken) { setIsConnected(false); return }
    if (Date.now() > expiresAt - 60_000) {
      const ok = await refreshAccessToken()
      if (!ok) return
      accessToken = localStorage.getItem(LS.ACCESS_TOKEN)
    }
    try {
      const res = await fetch('https://api.spotify.com/v1/me/player/currently-playing', {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (res.status === 204) {
        setIsPlaying(false); setCurrentTrack(null); return
      }
      if (res.status === 401) { setIsConnected(false); return }
      if (!res.ok) return
      const data = await res.json()
      if (!data.is_playing || !data.item) {
        setIsPlaying(false); setCurrentTrack(null); return
      }
      const track = {
        id:     data.item.id,
        title:  data.item.name,
        artist: data.item.artists[0]?.name || '',
      }
      setIsPlaying(true)
      setCurrentTrack(track)
      if (track.id !== lastTrackId.current) {
        lastTrackId.current = track.id
        announceTrack(track.title, track.artist)
      }
    } catch {
      // network error, skip this poll
    }
  }, [refreshAccessToken])

  const connectSpotify = useCallback(async () => {
    // Unlock iOS Safari TTS during user gesture
    if (window.speechSynthesis && !ttsUnlocked.current) {
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(''))
      ttsUnlocked.current = true
    }
    const { verifier, challenge } = await generatePKCE()
    const state = base64url(crypto.getRandomValues(new Uint8Array(16)))
    localStorage.setItem(LS.PKCE_VERIFIER, verifier)
    localStorage.setItem(LS.OAUTH_STATE,   state)
    const url = new URL('https://accounts.spotify.com/authorize')
    url.searchParams.set('client_id',             CLIENT_ID)
    url.searchParams.set('response_type',          'code')
    url.searchParams.set('redirect_uri',           REDIRECT_URI)
    url.searchParams.set('code_challenge_method',  'S256')
    url.searchParams.set('code_challenge',         challenge)
    url.searchParams.set('scope',                  SCOPE)
    url.searchParams.set('state',                  state)
    window.location.href = url.toString()
  }, [])

  const handleOAuthCallback = useCallback(async (params) => {
    const code        = params.get('code')
    const state       = params.get('state')
    const storedState = localStorage.getItem(LS.OAUTH_STATE)
    const verifier    = localStorage.getItem(LS.PKCE_VERIFIER)
    localStorage.removeItem(LS.OAUTH_STATE)
    localStorage.removeItem(LS.PKCE_VERIFIER)
    window.history.replaceState({}, '', '/')
    if (!code || state !== storedState || !verifier) return
    try {
      const res = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type:    'authorization_code',
          code,
          redirect_uri:  REDIRECT_URI,
          client_id:     CLIENT_ID,
          code_verifier: verifier,
        }),
      })
      if (!res.ok) return
      saveTokens(await res.json())
      setIsConnected(true)
    } catch {
      // oauth failed, stay disconnected
    }
  }, [])

  const disconnectSpotify = useCallback(() => {
    clearTokens()
    lastTrackId.current = null
    if (window.speechSynthesis) window.speechSynthesis.cancel()
    setIsConnected(false)
    setIsPlaying(false)
    setCurrentTrack(null)
  }, [])

  // Init: restore tokens or handle OAuth callback redirect
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('code')) {
      handleOAuthCallback(params)
      return
    }
    const { accessToken, expiresAt, refreshToken } = getStoredTokens()
    if (accessToken && Date.now() < expiresAt) {
      setIsConnected(true)
    } else if (refreshToken) {
      refreshAccessToken().then(ok => { if (ok) setIsConnected(true) })
    }
  }, [handleOAuthCallback, refreshAccessToken])

  // Polling
  useEffect(() => {
    if (!isConnected) return
    fetchCurrentlyPlaying()
    const id = setInterval(fetchCurrentlyPlaying, POLL_INTERVAL)
    return () => clearInterval(id)
  }, [isConnected, fetchCurrentlyPlaying])

  return { isConnected, isPlaying, currentTrack, connectSpotify, disconnectSpotify }
}
