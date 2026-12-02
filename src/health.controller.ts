import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { DatabaseService } from './database/database.service';
@ApiTags('Health') @Controller('health')
export class HealthController { constructor(private readonly database: DatabaseService) {} @Get() health() { try { return { status: 'ok', database: this.database.health() ? 'ok' : 'unavailable' }; } catch { return { status: 'unavailable', database: 'unavailable' }; } } }
