import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LoggerModule } from 'nestjs-pino';
import { APP_GUARD } from '@nestjs/core';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { HealthModule } from './health/health.module';
import { EmailModule } from './email/email.module';
import { UsersModule } from './users/users.module';
import { ContactsModule } from './contacts/contacts.module';
import { AuthModule } from './auth/auth.module';
import { StorageModule } from './storage/storage.module';
import { CalendarModule } from './calendar/calendar.module';
import { TripsModule } from './trips/trips.module';
import { TripFiltersModule } from './trips/trip-filters.module';
import { RoutesModule } from './routes/routes.module';
import { GeoModule } from './geo/geo.module';
import { TopologyModule } from './topology/topology.module';
import { ChecklistsModule } from './checklists/checklists.module';
import { GearModule } from './gear/gear.module';
import { MealsModule } from './meals/meals.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),

    // Логгер Pino
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const isDev = config.get<string>('NODE_ENV') !== 'production';
        return {
          pinoHttp: {
            // В dev — человекочитаемый вывод, в prod — JSON
            transport: isDev
              ? {
                  target: 'pino-pretty',
                  options: {
                    singleLine: true,
                    colorize: true,
                    translateTime: 'SYS:HH:MM:ss',
                    ignore: 'pid,hostname',
                  },
                }
              : undefined,
            // Уровень логирования: в dev — debug, в prod — info
            level: isDev ? 'debug' : 'info',
            // Автоматически подмешивать requestId в каждый лог
            genReqId: (req) =>
              req.headers['x-request-id'] || crypto.randomUUID(),
            // Что логировать в запросе/ответе
            customLogLevel: (req, res, err) => {
              if (res.statusCode >= 500 || err) return 'error';
              if (res.statusCode >= 400) return 'warn';
              return 'info';
            },
          },
        };
      },
    }),

    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url: config.get<string>('DATABASE_URL'),
        autoLoadEntities: true,
        synchronize: false,
      }),
    }),
    HealthModule,
    EmailModule,
    StorageModule,
    UsersModule,
    ContactsModule,
    AuthModule,
    CalendarModule,
    TripsModule,
    TripFiltersModule,
    RoutesModule,
    GeoModule,
    TopologyModule,
    ChecklistsModule,
    GearModule,
    MealsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
  ],
})
export class AppModule {}
