interface BluetoothRemoteGATTCharacteristicLike {
  uuid?: string;
  properties?: {
    writeWithoutResponse?: boolean;
    write?: boolean;
  };
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  writeValueWithResponse?: (value: BufferSource) => Promise<void>;
  writeValue: (value: BufferSource) => Promise<void>;
}

interface BluetoothRemoteGATTServiceLike {
  uuid?: string;
  getCharacteristic: (uuid: string) => Promise<BluetoothRemoteGATTCharacteristicLike>;
}

interface BluetoothRemoteGATTServerLike {
  connected: boolean;
  connect: () => Promise<BluetoothRemoteGATTServerLike>;
  disconnect: () => void;
  getPrimaryService: (uuid: string) => Promise<BluetoothRemoteGATTServiceLike>;
}

interface BluetoothDeviceLike {
  id: string;
  name?: string;
  gatt?: BluetoothRemoteGATTServerLike;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

interface NavigatorBluetoothLike {
  requestDevice: (options: {
    acceptAllDevices: boolean;
    optionalServices: string[];
  }) => Promise<BluetoothDeviceLike>;
}

// Global singleton to persist across React re-renders
let globalBluetoothDevice: BluetoothDeviceLike | null = null;
let globalCharacteristic: BluetoothRemoteGATTCharacteristicLike | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof localStorage !== 'undefined';
}

function normalizeUuid(uuid?: string): string {
  return (uuid || '').trim().toLowerCase();
}

function handleGattDisconnected() {
  globalCharacteristic = null;
  if (isBrowser()) {
    localStorage.removeItem('bluetoothConnected');
  }
}

export class BluetoothPrinter {
  private serviceUUID: string;
  private characteristicUUID: string;

  constructor(serviceUUID?: string, characteristicUUID?: string) {
    this.serviceUUID = serviceUUID || 'e7810a71-73ae-499d-8c15-faa9aef0c3f2';
    this.characteristicUUID = characteristicUUID || 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f';
  }

  private hasMatchingLiveCharacteristic(): boolean {
    if (!globalBluetoothDevice?.gatt?.connected || !globalCharacteristic) {
      return false;
    }
    if (globalCharacteristic.uuid) {
      return normalizeUuid(globalCharacteristic.uuid) === normalizeUuid(this.characteristicUUID);
    }
    return true;
  }

  async tryRestoreConnection(): Promise<boolean> {
    if (!isBrowser()) return false;

    const wasConnected = localStorage.getItem('bluetoothConnected') === 'true';
    const deviceId = localStorage.getItem('connectedDeviceId');

    if (!wasConnected || !deviceId) {
      return false;
    }

    if (this.hasMatchingLiveCharacteristic()) {
      return true;
    }

    // Clear stale flag if the actual GATT session is gone or UUID changed
    localStorage.removeItem('bluetoothConnected');
    return false;
  }

  async connect(): Promise<boolean> {
    if (!isBrowser()) return false;

    const nav = navigator as Navigator & { bluetooth?: NavigatorBluetoothLike };
    if (!nav.bluetooth) {
      console.error('❌ Web Bluetooth API is not available in this browser');
      return false;
    }

    let device: BluetoothDeviceLike | null = null;
    let gattServer: BluetoothRemoteGATTServerLike | null = null;

    try {
      const requestOptions = {
        acceptAllDevices: true,
        optionalServices: [
          this.serviceUUID,
          'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
          '000018f0-0000-1000-8000-00805f9b34fb',
          '49535343-fe7d-4ae5-8fa9-9fafd205e455',
          '0000ff00-0000-1000-8000-00805f9b34fb',
          '0000180a-0000-1000-8000-00805f9b34fb',
        ],
      };

      device = await nav.bluetooth.requestDevice(requestOptions);
      if (!device.gatt) {
        throw new Error('Selected Bluetooth device does not support GATT');
      }

      gattServer = await device.gatt.connect();
      if (!gattServer.connected) {
        throw new Error('Failed to connect to GATT server');
      }

      const service = await gattServer.getPrimaryService(this.serviceUUID);
      const characteristic = await service.getCharacteristic(this.characteristicUUID);

      // Detach listener and disconnect any prior distinct device to avoid GATT leaks
      if (globalBluetoothDevice) {
        if (globalBluetoothDevice.removeEventListener) {
          globalBluetoothDevice.removeEventListener('gattserverdisconnected', handleGattDisconnected);
        }
        if (globalBluetoothDevice !== device && globalBluetoothDevice.gatt?.connected) {
          try {
            globalBluetoothDevice.gatt.disconnect();
          } catch {
            // ignore disconnect error on prior device
          }
        }
      }

      globalBluetoothDevice = device;
      globalCharacteristic = characteristic;

      if (globalBluetoothDevice.addEventListener) {
        globalBluetoothDevice.addEventListener('gattserverdisconnected', handleGattDisconnected);
      }

      localStorage.setItem('bluetoothConnected', 'true');
      localStorage.setItem('connectedDeviceName', globalBluetoothDevice.name || '');
      localStorage.setItem('connectedDeviceId', globalBluetoothDevice.id);

      return true;
    } catch (error) {
      console.error('❌ Bluetooth connection error:', error);
      // Clean up partially opened GATT connection
      try {
        if (gattServer?.connected) {
          gattServer.disconnect();
        }
      } catch {
        // ignore disconnect failure
      }
      return false;
    }
  }

  async disconnect(): Promise<void> {
    if (globalBluetoothDevice?.removeEventListener) {
      globalBluetoothDevice.removeEventListener('gattserverdisconnected', handleGattDisconnected);
    }
    if (globalBluetoothDevice?.gatt?.connected) {
      globalBluetoothDevice.gatt.disconnect();
    }
    globalBluetoothDevice = null;
    globalCharacteristic = null;

    if (isBrowser()) {
      localStorage.removeItem('bluetoothConnected');
      localStorage.removeItem('connectedDeviceName');
      localStorage.removeItem('connectedDeviceId');
    }
  }

  isConnected(): boolean {
    const live = this.hasMatchingLiveCharacteristic();
    if (!live && isBrowser() && localStorage.getItem('bluetoothConnected') === 'true') {
      localStorage.removeItem('bluetoothConnected');
    }
    return live;
  }

  getDeviceName(): string | null {
    if (globalBluetoothDevice?.name) return globalBluetoothDevice.name;
    if (isBrowser()) return localStorage.getItem('connectedDeviceName');
    return null;
  }

  async sendData(data: string | Uint8Array): Promise<boolean> {
    if (!this.hasMatchingLiveCharacteristic()) {
      console.warn('⚠️ Bluetooth printer not connected');
      return false;
    }

    const executeWrite = async (): Promise<boolean> => {
      try {
        let dataArray: Uint8Array;
        if (typeof data === 'string') {
          // Preserve ESC/POS single-byte commands (< 0x100) while safely transliterating high Unicode
          const sanitized = data
            .replace(/\u20A6/g, 'N')
            .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
            .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
            .replace(/[\u2013\u2014\u2212]/g, '-')
            .replace(/\u2026/g, '...')
            .replace(/\u00A0/g, ' ');
          dataArray = new Uint8Array(sanitized.length);
          for (let i = 0; i < sanitized.length; i++) {
            const code = sanitized.charCodeAt(i);
            dataArray[i] = code <= 0xff ? code : 0x3f; // '?' for any unsupported Unicode > 255
          }
        } else {
          dataArray = data;
        }

        // Safe BLE chunk size compatible with thermal receipt printer MTU limits
        const chunkSize = 100;

        for (let i = 0; i < dataArray.length; i += chunkSize) {
          const activeChar = globalCharacteristic;
          if (!globalBluetoothDevice?.gatt?.connected || !activeChar) {
            throw new Error('Bluetooth printer disconnected during print');
          }
          const chunk = dataArray.slice(i, i + chunkSize);
          if (
            activeChar.properties?.writeWithoutResponse &&
            typeof activeChar.writeValueWithoutResponse === 'function'
          ) {
            await activeChar.writeValueWithoutResponse(chunk);
          } else if (typeof activeChar.writeValueWithResponse === 'function') {
            await activeChar.writeValueWithResponse(chunk);
          } else {
            await activeChar.writeValue(chunk);
          }
          await new Promise((resolve) => setTimeout(resolve, 40));
        }

        return true;
      } catch (error) {
        console.error('❌ Error sending Bluetooth data:', error);
        return false;
      }
    };

    // Serialize concurrent BLE writes so chunks never interleave or collide
    const resultPromise = writeQueue.then(executeWrite, executeWrite);
    writeQueue = resultPromise.then(
      () => undefined,
      () => undefined
    );
    return resultPromise;
  }
}
