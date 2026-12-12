'use strict';

// Proveedores de QR bancario. Toda la comunicación con el banco vive aquí,
// así el resto del sistema no depende de la API concreta.

// Para desarrollo y pruebas: genera un QR de texto que NO es un QR de pago real.
class MockQrProvider {
  constructor() {
    this.name = 'mock';
  }

  async createQr({ referencia, monto }) {
    return {
      externalId: `mock-${referencia}`,
      payload: `LUCKY-MOCK-QR|${referencia}|${monto}`,
    };
  }
}

// Adaptador para Bisa QR (empresas). Pendiente: requiere la documentación técnica del banco
// (endpoints, formato de la solicitud, formato del QR y del aviso de pago) y las credenciales.
class BisaQrProvider {
  constructor(cfg) {
    this.name = 'bisa';
    this.cfg = cfg;
  }

  async createQr() {
    if (!this.cfg.apiUrl || !this.cfg.apiKey) {
      throw new Error('Bisa QR no está configurado: defina BISA_API_URL y BISA_API_KEY en el servidor.');
    }
    throw new Error('La integración con Bisa QR aún no está implementada. Falta la documentación técnica del banco.');
  }
}

function getQrProvider(config) {
  if (config.qrProvider === 'bisa') return new BisaQrProvider(config.bisa);
  return new MockQrProvider();
}

module.exports = { getQrProvider, MockQrProvider, BisaQrProvider };
