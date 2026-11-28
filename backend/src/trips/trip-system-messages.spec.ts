import { describe, expect, it } from 'vitest';

import type { User } from '../users/entities/user.entity';
import {
  applicationCreated,
  applicationRejected,
  applicationWithdrawn,
  invitationDeclined,
  invitationMessage,
  participantAccepted,
  participantExcluded,
  participantOnRoute,
  participantReturned,
  roleAssigned,
  roleChatKinds,
  roleRemoved,
  statusChanged,
  virtualParticipantAdded,
  virtualParticipantRemoved,
} from './trip-system-messages';

/**
 * Тексты системных сообщений чата (28.11.2026).
 *
 * Заказчик просил конкретные формулировки и пол: «Борис подал заявку»,
 * «Анна принята в состав группы», «Анна покинула группу». Собирать их
 * в сервисе — значит проверять через базу; здесь чистая фабрика.
 */
function person(
  id: string,
  displayName: string,
  gender: 'm' | 'f',
  extra: Partial<User> = {},
): User {
  return {
    id,
    displayName,
    gender,
    avatarUrl: null,
    isVirtual: false,
    ...extra,
  } as unknown as User;
}

const anna = person('u-anna', 'Анна', 'f');
const boris = person('u-boris', 'Борис', 'm');

describe('системные сообщения чата', () => {
  it('заявка и отказ согласуются с полом, имя — отдельным куском', () => {
    expect(applicationCreated(boris).body).toBe('Борис подал заявку на участие');
    expect(applicationCreated(anna).body).toBe('Анна подала заявку на участие');
    expect(applicationWithdrawn(anna).body).toBe(
      'Анна отозвала заявку на участие',
    );
    expect(applicationRejected(boris).body).toBe(
      'Борис не принят в состав группы',
    );

    const created = applicationCreated(anna);
    expect(created.data.segments).toEqual([
      { text: 'Анна', userId: 'u-anna' },
      { text: ' подала заявку на участие' },
    ]);
    expect(created.data.users).toEqual([
      {
        id: 'u-anna',
        name: 'Анна',
        avatarUrl: null,
        gender: 'f',
        isVirtual: false,
      },
    ]);
  });

  it('принятие и отказ приглашённого — по-русски', () => {
    expect(participantAccepted(anna).body).toBe('Анна принята в состав группы');
    expect(invitationDeclined(boris).body).toBe(
      'Борис не смог принять участие',
    );
  });

  it('смена статуса: идёт, проблемы, не идёт, покинула группу', () => {
    expect(statusChanged(anna, 'going', 'maybe').body).toBe('Анна идёт');
    expect(statusChanged(anna, 'maybe', 'going').body).toBe(
      'Анна: проблемы с участием',
    );
    expect(statusChanged(anna, 'declined', 'maybe').body).toBe('Анна не идёт');
    expect(statusChanged(anna, 'declined', 'going').body).toBe(
      'Анна покинула группу',
    );
  });

  it('роли — в творительном и родительном падеже из справочника', () => {
    const doctor = { code: 'doctor', name: 'Медик' };
    expect(roleAssigned(anna, doctor).body).toBe('Анна назначена медиком');
    expect(roleRemoved(boris, doctor).body).toBe(
      'Борис освобождён от роли медика',
    );
  });

  it('тематические чаты ролей: завхоз — питание, медик — аптечка', () => {
    expect(roleChatKinds({ code: 'quartermaster' })).toEqual(['trip_meals']);
    expect(roleChatKinds({ code: 'doctor' })).toEqual(['trip_first_aid']);

    // Остальные роли живут только в «Участниках»: заказчик просил две
    // закладки, и «Снаряжение» завхоза сюда не входит.
    expect(roleChatKinds({ code: 'repairman' })).toEqual([]);
    expect(roleChatKinds({ code: 'organizer' })).toEqual([]);
  });

  it('перекличка и исключение', () => {
    expect(participantOnRoute(anna).body).toBe('Анна на маршруте');
    expect(participantReturned(anna).body).toBe('Анна вернулась с маршрута');
    expect(participantExcluded(boris).body).toBe('Борис исключён из состава');
  });

  it('приглашения — одной записью на приглашающего', () => {
    const invitation = invitationMessage(boris, [anna, person('u-zoya', 'Зоя', 'f')]);

    expect(invitation.body).toBe('Борис пригласил Анна, Зоя');
    expect(invitation.data.kind).toBe('invite');
    expect(invitation.data.actorId).toBe('u-boris');
    expect(invitation.data.invitees).toEqual(['u-anna', 'u-zoya']);
    // Имена — отдельными ссылками, а не текстом в строке.
    expect(
      invitation.data.segments.filter((segment) => segment.userId),
    ).toHaveLength(3);
  });

  it('виртуального добавляет и исключает человек, а не «без аккаунта»', () => {
    const viktor = person('u-viktor', 'Виктор', 'm', { isVirtual: true });

    expect(virtualParticipantAdded(boris, viktor).body).toBe(
      'Борис добавил участника Виктор',
    );
    expect(virtualParticipantRemoved(anna, viktor).body).toBe(
      'Анна исключила участника Виктор',
    );
  });
});
