# Louder sound in the projector launcher's own player

Some films sound too quiet on the projector even at full volume. Usually they have 5.1 surround sound:
the dialogue lives in the centre channel, and squeezing six channels into the projector's two speakers
lowers the level to avoid distortion. Films are also mixed quieter than TV, to leave room for
explosions. Home Cinema's web player has a **Louder dialogue** switch (Audio, Subtitles & Quality panel)
that fixes this on the server. The launcher's own player can get the same result in either of two ways.

## 1. When it plays the file itself (`/api/files/:id/raw`): Android's LoudnessEnhancer

The server never touches the sound in this case, so the boost has to happen on the projector. Android
has a built-in effect for it (with a limiter, so it doesn't distort). With Media3 / ExoPlayer:

```kotlin
import android.media.audiofx.LoudnessEnhancer
import androidx.media3.common.Player

private var enhancer: LoudnessEnhancer? = null
private var boostMb = 0          // millibels: 600 = +6 dB, 1000 = +10 dB. Keep a per-device setting.

private fun applyBoost(sessionId: Int) {
    enhancer?.release()
    enhancer = if (boostMb > 0 && sessionId != 0) LoudnessEnhancer(sessionId).apply {
        setTargetGain(boostMb)
        enabled = true
    } else null
}

// after building the player:
player.addListener(object : Player.Listener {
    override fun onAudioSessionIdChanged(audioSessionId: Int) = applyBoost(audioSessionId)
})
applyBoost(player.audioSessionId)

// in onDestroy():
enhancer?.release()
```

A menu entry with Off / +6 dB / +10 dB is plenty.

## 2. When it asks the server for a stream (`POST /api/play`): `"boost": true`

Add `"boost": true` to the request. The server then sends the sound reworked: the centre channel
(dialogue) at full level in the stereo mix, and the loudness evened out to the level streaming services
use (EBU R128, −16 LUFS). The picture is still copied untouched, so it's light work for the Mac. The
reply's `sending.audio` is `"boosted"`.

```json
{ "fileId": "…", "start": 0, "caps": { "hevc": true, "ac3": true, "eac3": true, "appleHls": false }, "boost": true }
```

This is also a way to get louder dialogue for a file the projector could play by itself: with the boost
on, request the stream instead of the raw file.
