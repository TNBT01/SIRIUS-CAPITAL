export class CancelledError extends Error {
    constructor(){
        super('cancelled');
        this.name = 'CancelledError';
    }
}
