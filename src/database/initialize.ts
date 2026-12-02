import 'dotenv/config';
import { DatabaseService } from './database.service';
const database = new DatabaseService();
void database.onModuleDestroy();
