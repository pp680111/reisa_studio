import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AUTOSTART_HIDDEN_ARG,
  getAutoLaunchStatus,
  isStartedHidden,
  setAutoLaunch,
} from '../src/main/auto-launch.ts';

function createMemoryHost(overrides = {}) {
  const calls = [];
  let state = { openAtLogin: false, openAsHidden: false, wasOpenedAsHidden: false };
  const host = {
    platform: 'win32',
    isPackaged: true,
    execPath: 'C:\\Program Files\\Reisa Studio\\Reisa Studio.exe',
    env: {},
    argv: ['Reisa Studio.exe'],
    homeDir: 'C:\\Users\\test',
    getLoginItemSettings(options) {
      calls.push({ type: 'get', options });
      if (typeof overrides.getLoginItemSettings === 'function') {
        return overrides.getLoginItemSettings(options, state);
      }
      return state;
    },
    setLoginItemSettings(settings) {
      calls.push({ type: 'set', settings });
      state = {
        ...state,
        openAtLogin: settings.openAtLogin,
        openAsHidden: settings.openAsHidden,
      };
    },
    ...overrides,
  };
  return { host, calls };
}

test('非打包态禁用开机自启读取与写入', async () => {
  const { host, calls } = createMemoryHost({ isPackaged: false });
  const status = await getAutoLaunchStatus(host);
  assert.equal(status.supported, false);
  assert.equal(status.enabled, false);
  assert.ok(status.reason);
  await assert.rejects(() => setAutoLaunch(host, true), /仅打包安装后的桌面应用/);
  assert.equal(calls.length, 0);
});

test('Windows 开关写入与清除 --autostart-hidden 启动项', async () => {
  let storedArgs = [];
  let storedOpen = false;
  const { host, calls } = createMemoryHost({
    platform: 'win32',
    getLoginItemSettings(options) {
      if (options?.args) {
        const match =
          storedOpen &&
          options.path === host.execPath &&
          JSON.stringify(options.args) === JSON.stringify(storedArgs);
        return { openAtLogin: match };
      }
      return { openAtLogin: storedOpen };
    },
    setLoginItemSettings(settings) {
      calls.push({ type: 'set', settings });
      storedOpen = settings.openAtLogin;
      storedArgs = settings.args ?? [];
    },
  });

  const enabledStatus = await setAutoLaunch(host, true);
  assert.deepEqual(enabledStatus, { supported: true, enabled: true });
  assert.deepEqual(calls.at(-1), {
    type: 'set',
    settings: {
      openAtLogin: true,
      path: host.execPath,
      args: [AUTOSTART_HIDDEN_ARG],
    },
  });

  const disabledStatus = await setAutoLaunch(host, false);
  assert.deepEqual(disabledStatus, { supported: true, enabled: false });
  const setCalls = calls.filter((entry) => entry.type === 'set');
  assert.equal(setCalls.length, 3);
  assert.equal(setCalls[1].settings.openAtLogin, false);
  assert.equal(setCalls[2].settings.openAtLogin, false);
});

test('macOS 开启 openAsHidden 并识别静默启动标志', async () => {
  const { host, calls } = createMemoryHost({
    platform: 'darwin',
    execPath: '/Applications/Reisa Studio.app/Contents/MacOS/Reisa Studio',
  });

  const enabled = await setAutoLaunch(host, true);
  assert.deepEqual(enabled, { supported: true, enabled: true });
  assert.deepEqual(calls.find((entry) => entry.type === 'set')?.settings, {
    openAtLogin: true,
    openAsHidden: true,
  });

  assert.equal(isStartedHidden(host), false);
  assert.equal(
    isStartedHidden({
      ...host,
      argv: ['Reisa Studio', AUTOSTART_HIDDEN_ARG],
    }),
    true,
  );
  assert.equal(
    isStartedHidden({
      ...host,
      getLoginItemSettings: () => ({ openAtLogin: true, wasOpenedAsHidden: true }),
    }),
    true,
  );
});

test('Linux XDG autostart 读写优先使用 APPIMAGE 路径', async () => {
  const configHome = await mkdtemp(join(tmpdir(), 'reisa-xdg-'));
  try {
    const { host } = createMemoryHost({
      platform: 'linux',
      execPath: '/tmp/.mount_Reisa123/reisa-studio',
      env: {
        XDG_CONFIG_HOME: configHome,
        APPIMAGE: '/home/user/Apps/Reisa Studio.AppImage',
      },
    });

    assert.deepEqual(await getAutoLaunchStatus(host), { supported: true, enabled: false });

    const enabled = await setAutoLaunch(host, true);
    assert.deepEqual(enabled, { supported: true, enabled: true });

    const desktopPath = join(configHome, 'autostart', 'studio.reisa.app.desktop');
    const content = await readFile(desktopPath, 'utf8');
    assert.match(content, /Exec="\/home\/user\/Apps\/Reisa Studio\.AppImage" --autostart-hidden/);

    // 模拟桌面环境手动禁用
    await writeFile(desktopPath, `${content}X-GNOME-Autostart-enabled=false\n`, 'utf8');
    assert.deepEqual(await getAutoLaunchStatus(host), { supported: true, enabled: false });

    const disabled = await setAutoLaunch(host, false);
    assert.deepEqual(disabled, { supported: true, enabled: false });
    assert.equal(existsSync(desktopPath), false);

    // 确认无 APPIMAGE 时回落 execPath
    await mkdir(join(configHome, 'autostart'), { recursive: true });
    const fallbackHost = { ...host, env: { XDG_CONFIG_HOME: configHome } };
    await setAutoLaunch(fallbackHost, true);
    const fallbackContent = await readFile(desktopPath, 'utf8');
    assert.match(
      fallbackContent,
      /Exec="\/tmp\/\.mount_Reisa123\/reisa-studio" --autostart-hidden/,
    );
  } finally {
    await rm(configHome, { recursive: true, force: true });
  }
});
