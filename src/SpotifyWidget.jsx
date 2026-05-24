export default function SpotifyWidget({ isConnected, isPlaying, currentTrack, connectSpotify, disconnectSpotify }) {
  if (!isConnected) {
    return (
      <div className="spotify-widget">
        <button className="spotify-connect-btn" onClick={connectSpotify}>
          SPOTIFY KOPPELEN
        </button>
      </div>
    )
  }

  return (
    <div className="spotify-widget">
      <span className={`spotify-now-playing${isPlaying ? ' spotify-now-playing--active' : ''}`}>
        {isPlaying && currentTrack
          ? `▶ ${currentTrack.title} — ${currentTrack.artist}`
          : '○ Spotify verbonden'}
      </span>
      <button className="spotify-disconnect" onClick={disconnectSpotify}>
        loskoppelen
      </button>
    </div>
  )
}
