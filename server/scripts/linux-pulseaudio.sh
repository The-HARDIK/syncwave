#!/usr/bin/env bash
# SyncWave Ubuntu Linux Audio Routing Setup
# Creates a virtual PulseAudio null sink ("syncwave_sink") so headless Chromium
# outputs audio without physical speakers, and FFmpeg captures "syncwave_sink.monitor".
set -euo pipefail

SINK_NAME="${SYNCWAVE_SINK:-syncwave_sink}"

if ! command -v pulseaudio >/dev/null 2>&1 && ! command -v pactl >/dev/null 2>&1; then
  echo "Installing PulseAudio and FFmpeg..."
  sudo apt-get update -y
  sudo apt-get install -y pulseaudio pulseaudio-utils ffmpeg
fi

# Start PulseAudio daemon if not running (common on headless cloud VMs)
if ! pactl info >/dev/null 2>&1; then
  echo "Starting PulseAudio daemon in headless mode..."
  pulseaudio --start --exit-idle-time=-1 || true
  sleep 1
fi

# Create virtual null sink idempotently
if pactl list short sinks | awk '{print $2}' | grep -qx "${SINK_NAME}"; then
  echo "PulseAudio sink '${SINK_NAME}' already exists."
else
  echo "Creating PulseAudio virtual sink '${SINK_NAME}'..."
  pactl load-module module-null-sink \
    sink_name="${SINK_NAME}" \
    sink_properties=device.description="SyncWave_Virtual_Audio_Sink"
fi

# Set as default sink so Chromium routes audio here automatically
pactl set-default-sink "${SINK_NAME}"

echo ""
echo "PulseAudio ready!"
echo "  Sink:    ${SINK_NAME}"
echo "  Monitor: ${SINK_NAME}.monitor"
echo ""
echo "Run the SyncWave server with:"
echo "  PULSE_SINK=${SINK_NAME} PULSE_SOURCE=${SINK_NAME}.monitor AUDIO_CAPTURE_MODE=pulse npm start"
