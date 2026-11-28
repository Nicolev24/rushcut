// Vrai essai de conversion avec FFmpeg (sauté si FFmpeg n'est pas installé).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyserSonde, argumentsFfmpeg } from '../traitement/sonde.mjs';

const ffmpegPresent = (() => {
	try {
		execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
		return true;
	} catch {
		return false;
	}
})();

const sonde = (f: string) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', f]).toString());

describe.skipIf(!ffmpegPresent)('conversion réelle', () => {
	it('HDR HLG tourné en portrait → 1080p SDR, proxy, vignettes', () => {
		const d = mkdtempSync(join(tmpdir(), 'rushcut-'));
		const brut = join(d, 'brut.mov');
		const source = join(d, 'source.mov');
		execFileSync('ffmpeg', [
			'-loglevel', 'error', '-y',
			'-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=60,format=yuv420p10le',
			'-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
			'-t', '3', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error',
			'-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc',
			'-c:a', 'aac', brut
		]);
		execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-display_rotation', '90', '-i', brut, '-c', 'copy', source]);
		const info = analyserSonde(sonde(source));
		expect(info.orientation).toBe('portrait');
		const chemins = { source, travail: join(d, 't.mp4'), proxy: join(d, 'p.mp4'), vignettes: join(d, 'v.jpg') };
		execFileSync('ffmpeg', argumentsFfmpeg(info, chemins), { stdio: 'ignore' });

		const t = sonde(chemins.travail).streams.find((s: { codec_type: string }) => s.codec_type === 'video');
		expect([t.width, t.height]).toEqual([720, 1280]);
		expect(t.codec_name).toBe('h264');
		expect(t.color_transfer).toBe('bt709');
		expect(t.avg_frame_rate).toBe('60/1');
		const p = sonde(chemins.proxy).streams.find((s: { codec_type: string }) => s.codec_type === 'video');
		expect(p.avg_frame_rate).toBe('30/1');
		expect(p.height).toBe(1280);
		expect(sonde(chemins.proxy).streams.some((s: { codec_type: string }) => s.codec_type === 'audio')).toBe(true);
		expect(statSync(chemins.vignettes).size).toBeGreaterThan(500);
	}, 60000);
});
