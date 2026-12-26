export class AudioFileError extends Error {}

let registered = false;

export async function encodeMp3(
	file: File,
	bitrate: number,
	signal: AbortSignal,
	onProgress: (fraction: number) => void,
): Promise<Blob> {
	const [
		{
			BlobSource,
			BufferTarget,
			Conversion,
			Input,
			MP4,
			Mp3OutputFormat,
			Output,
		},
		{ registerMp3Encoder },
	] = await Promise.all([
		import("mediabunny"),
		import("@mediabunny/mp3-encoder"),
	]);
	signal.throwIfAborted();
	if (!registered) {
		registerMp3Encoder();
		registered = true;
	}

	const input = new Input({ formats: [MP4], source: new BlobSource(file) });
	try {
		const track = await input.getPrimaryAudioTrack();
		if (!track) throw new AudioFileError("这个 MP4 没有音轨。");
		if (!(await track.canDecode())) {
			throw new AudioFileError(
				"当前浏览器不支持这条音轨，请尝试使用最新版 Chrome 或 Edge。",
			);
		}
		const target = new BufferTarget();
		const output = new Output({ format: new Mp3OutputFormat(), target });
		const conversion = await Conversion.init({
			input,
			output,
			tracks: "primary",
			video: { discard: true },
			audio: {
				codec: "mp3",
				bitrate,
				sampleRate: 44100,
				numberOfChannels: Math.min(2, await track.getNumberOfChannels()),
				forceTranscode: true,
			},
			tags: {},
		});
		if (!conversion.isValid)
			throw new AudioFileError("这条音轨无法重新编码为 MP3。");
		signal.throwIfAborted();
		conversion.onProgress = onProgress;
		const cancel = () => {
			void conversion.cancel().catch(() => {});
		};
		signal.addEventListener("abort", cancel, { once: true });
		try {
			await conversion.execute();
		} finally {
			signal.removeEventListener("abort", cancel);
		}
		signal.throwIfAborted();
		if (!target.buffer?.byteLength)
			throw new AudioFileError("没有得到可下载的音频。");
		return new Blob([target.buffer], { type: "audio/mpeg" });
	} finally {
		input.dispose();
	}
}
