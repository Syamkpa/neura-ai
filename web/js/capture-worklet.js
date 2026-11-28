// AudioWorklet: forwards raw microphone samples to the main thread for voice-activity detection and recording.
class NeuraCapture extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor("neura-capture", NeuraCapture);
