'use strict';

class AppError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// errors: { campo: 'mensaje' }, se muestra junto a cada campo del formulario.
class ValidationError extends AppError {
  constructor(errors) {
    super('Hay campos por revisar.', 422);
    this.errors = errors;
  }
}

class ForbiddenError extends AppError {
  constructor() {
    super('No tiene permiso para realizar esta acción.', 403);
  }
}

class NotFoundError extends AppError {
  constructor(what = 'Registro') {
    super(`${what} no encontrado.`, 404);
  }
}

module.exports = { AppError, ValidationError, ForbiddenError, NotFoundError };
