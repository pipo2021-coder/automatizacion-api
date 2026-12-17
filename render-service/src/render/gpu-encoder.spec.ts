import * as childProcess from 'node:child_process';
import { detectVideoEncoder } from './gpu-encoder';

jest.mock('node:child_process', () => ({
  execFile: jest.fn(),
}));

type ExecFileCallback = (
  error: Error | null,
  result?: { stdout: string; stderr: string },
) => void;

describe('detectVideoEncoder', () => {
  beforeEach(() => {
    (childProcess.execFile as unknown as jest.Mock).mockReset();
  });

  it('returns h264_nvenc when a real test encode with it succeeds', async () => {
    (childProcess.execFile as unknown as jest.Mock).mockImplementation(
      (_file: string, _args: string[], callback: ExecFileCallback) => {
        callback(null, { stdout: '', stderr: '' });
      },
    );

    const result = await detectVideoEncoder();

    expect(result).toBe('h264_nvenc');
  });

  it('falls back to libx264 when the test encode fails (no GPU, no nvidia-container-toolkit, driver mismatch, etc.)', async () => {
    (childProcess.execFile as unknown as jest.Mock).mockImplementation(
      (_file: string, _args: string[], callback: ExecFileCallback) => {
        callback(new Error('Cannot init CUDA'));
      },
    );

    const result = await detectVideoEncoder();

    expect(result).toBe('libx264');
  });

  it('runs a real 1-frame test encode against ffmpeg, not just a static encoder-list check', async () => {
    const execFileMock = childProcess.execFile as unknown as jest.Mock;
    execFileMock.mockImplementation(
      (_file: string, _args: string[], callback: ExecFileCallback) => {
        callback(null, { stdout: '', stderr: '' });
      },
    );

    await detectVideoEncoder();

    const [file, args] = execFileMock.mock.calls[0] as [string, string[]];
    expect(file).toBe('ffmpeg');
    expect(args).toContain('h264_nvenc');
    expect(args).toContain('-frames:v');
  });
});
