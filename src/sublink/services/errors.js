export class ServiceError extends Error {
    constructor(message, status = 500) {
        super(message);
        this.name = 'ServiceError';
        this.status = status;
    }
}

export class InvalidConfigError extends ServiceError {
    constructor(message = 'Invalid config') {
        super(message, 400);
        this.name = 'InvalidConfigError';
    }
}
