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

function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof localStorage !== 'undefined';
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

  async tryRestoreConnection(): Promise<boolean> {
    if (!isBrowser()) return false;

    const wasConnected = localStorage.getItem('bluetoothConnected') === 'true';
    const deviceId = localStorage.getItem('connectedDeviceId');

    if (!wasConnected || !deviceId) {
      return false;
    }

    if (globalBluetoothDevice?.gatt?.connected && globalCharacteristic) {
      return true;
    }

    // Clear stale flag if the actual GATT session is gone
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

      // Detach listener from any prior device
      if (globalBluetoothDevice && globalBluetoothDevice.removeEventListener) {
        globalBluetoothDevice.removeEventListener('gattserverdisconnected', handleGattDisconnected);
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
    const live = Boolean(globalBluetoothDevice?.gatt?.connected && globalCharacteristic !== null);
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
    if (!globalBluetoothDevice?.gatt?.connected || !globalCharacteristic) {
      console.warn('⚠️ Bluetooth printer not connected');
      return false;
    }

    try {
      let dataArray: Uint8Array;
      if (typeof data === 'string') {
        const sanitized = data.replace(/\u20A6/g, 'N');
        dataArray = new Uint8Array(sanitized.length);
        for (let i = 0; i < sanitized.length; i++) {
          dataArray[i] = sanitized.charCodeAt(i) & 0xff;
        }
      } else {
        dataArray = data;
      }

      // Safe BLE chunk size compatible with thermal receipt printer MTU limits
      const chunkSize = 100;

      for (let i = 0; i < dataArray.length; i += chunkSize) {
        const chunk = dataArray.slice(i, i + chunkSize);
        if (
          globalCharacteristic.properties?.writeWithoutResponse &&
          typeof globalCharacteristic.writeValueWithoutResponse === 'function'
        ) {
          await globalCharacteristic.writeValueWithoutResponse(chunk);
        } else if (typeof globalCharacteristic.writeValueWithResponse === 'function') {
          await globalCharacteristic.writeValueWithResponse(chunk);
        } else {
          await globalCharacteristic.writeValue(chunk);
        }
        await new Promise((resolve) => setTimeout(resolve, 40));
      }

      return true;
    } catch (error) {
      console.error('❌ Error sending Bluetooth data:', error);
      return false;
    }
  }
}
