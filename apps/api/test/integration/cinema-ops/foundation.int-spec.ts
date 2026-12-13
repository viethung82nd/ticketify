import { ApprovalErrorCode, AuthErrorCode, Role, type StaffScope } from '@ticketify/shared';
import { ManagerApprovalService } from '../../../src/modules/cinema-ops/manager-approval.service';
import { bodyOf, errorOf } from '../../support/http';
import { cinemaOpsHarness, NOW, PIN } from './harness';

/**
 * Phase A (docs/archive/implementation/multi-cinema-architecture.md MC-3, MC-4, MC-5): staff
 * tied to one cinema, suspension and role changes effective at once, the manager PIN.
 */
describe('Cinema operations foundation (real Postgres + Redis)', () => {
  const h = cinemaOpsHarness();

  describe('MC-3 staff of a cinema', () => {
    it('a POS_STAFF of a cinema works in every room of it, and in no room of another', async () => {
      const a = await h.cinemaWithManager();
      const b = await h.cinemaWithManager();
      const secondRoom = await h.addRoom(a.manager.id, a.cinema.id);
      const staff = await h.staffOf(a.cinema.id);

      const scope = bodyOf<StaffScope>(await h.as(staff.id, 'get', '/staff/scope'));
      expect(scope.allRooms).toBe(false);
      expect(scope.rooms.map((room) => room.id).sort()).toEqual([a.room.id, secondRoom.id].sort());
      expect(scope.rooms.some((room) => room.id === b.room.id)).toBe(false);
    });

    it('a room added later to the cinema is in scope at once', async () => {
      const a = await h.cinemaWithManager();
      const staff = await h.staffOf(a.cinema.id, Role.TICKET_CHECKER);
      const later = await h.addRoom(a.manager.id, a.cinema.id);
      const scope = bodyOf<StaffScope>(await h.as(staff.id, 'get', '/staff/scope'));
      expect(scope.rooms.map((room) => room.id)).toContain(later.id);
    });

    it('one cinema per employee: a second assignment is refused by the database', async () => {
      const a = await h.cinemaWithManager();
      const b = await h.cinemaWithManager();
      const staff = await h.staffOf(a.cinema.id);
      await expect(
        h.ctx.db.prisma.cinemaStaff.create({ data: { userId: staff.id, cinemaId: b.cinema.id } }),
      ).rejects.toThrow();
    });
  });

  describe('MC-4 suspension and role changes apply to tokens already issued', () => {
    it('a locked member of staff is refused on the next request with the old token', async () => {
      const a = await h.cinemaWithManager();
      const staff = await h.staffOf(a.cinema.id);
      const token = await h.tokenFor(staff.id);
      const call = () => h.withToken(token, 'get', '/staff/scope');
      expect((await call()).status).toBe(200);

      await h.ctx.db.prisma.user.update({
        where: { id: staff.id },
        data: { lockedAt: new Date(NOW), lockedReason: 'Nghỉ việc' },
      });
      const res = await call();
      expect(res.status).toBe(401);
      expect(errorOf(res).code).toBe(AuthErrorCode.ACCOUNT_LOCKED);
    });

    it('a manager demoted to USER loses the manager routes with the old token', async () => {
      const a = await h.cinemaWithManager();
      const token = await h.tokenFor(a.manager.id);
      await h.ctx.db.prisma.user.update({
        where: { id: a.manager.id },
        data: { role: Role.USER },
      });
      const res = await h.withToken(token, 'get', `/manager/cinemas/${a.cinema.id}`);
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe(AuthErrorCode.FORBIDDEN);
    });

    it('customer routes are not affected', async () => {
      const user = await h.newUser(Role.USER);
      expect((await h.as(user.id, 'get', '/me')).status).toBe(200);
    });
  });

  describe('MC-5 manager PIN', () => {
    it('PUT /me/manager-pin needs the current password and a 6-digit PIN', async () => {
      const manager = await h.newUser(Role.CINEMA_MANAGER, 'Mat-khau-dung-1');
      const wrong = await h.as(manager.id, 'put', '/me/manager-pin', {
        currentPassword: 'sai-mat-khau',
        pin: '123456',
      });
      expect(wrong.status).toBe(422);
      const short = await h.as(manager.id, 'put', '/me/manager-pin', {
        currentPassword: 'Mat-khau-dung-1',
        pin: '1234',
      });
      expect(short.status).toBe(400);
      const ok = await h.as(manager.id, 'put', '/me/manager-pin', {
        currentPassword: 'Mat-khau-dung-1',
        pin: '123456',
      });
      expect(ok.status).toBe(204);
      const stored = await h.ctx.db.prisma.user.findUniqueOrThrow({ where: { id: manager.id } });
      expect(stored.managerPinHash).toMatch(/^\$argon2id\$/);
    });

    it('customers and staff cannot set a manager PIN', async () => {
      const user = await h.newUser(Role.POS_STAFF);
      const res = await h.as(user.id, 'put', '/me/manager-pin', {
        currentPassword: 'x',
        pin: '123456',
      });
      expect(res.status).toBe(403);
    });

    it('approves with the right PIN, refuses a wrong PIN, another cinema and a non-manager', async () => {
      const a = await h.cinemaWithManager();
      const b = await h.cinemaWithManager();
      const approvals = h.ctx.app.get(ManagerApprovalService);
      const self = { id: a.manager.id, role: Role.CINEMA_MANAGER };

      await expect(approvals.approve(self, a.cinema.id, { managerPin: PIN })).resolves.toBe(
        a.manager.id,
      );
      await expect(
        approvals.approve(self, a.cinema.id, { managerPin: '000000' }),
      ).rejects.toMatchObject({
        response: { code: ApprovalErrorCode.MANAGER_PIN_INVALID },
      });
      await expect(approvals.approve(self, b.cinema.id, { managerPin: PIN })).rejects.toMatchObject(
        { response: { code: ApprovalErrorCode.MANAGER_PIN_INVALID } },
      );

      // At the counter: staff type a manager's email and PIN.
      const staff = await h.staffOf(a.cinema.id);
      const asStaff = { id: staff.id, role: Role.POS_STAFF };
      await expect(
        approvals.approve(asStaff, a.cinema.id, {
          managerPin: PIN,
          managerEmail: a.manager.email.toUpperCase(),
        }),
      ).resolves.toBe(a.manager.id);
      // A staff member's own "PIN" approves nothing.
      await expect(
        approvals.approve(asStaff, a.cinema.id, { managerPin: PIN }),
      ).rejects.toMatchObject({ response: { code: ApprovalErrorCode.MANAGER_PIN_INVALID } });
      // The manager of cinema B cannot approve for cinema A.
      await expect(
        approvals.approve(asStaff, a.cinema.id, { managerPin: PIN, managerEmail: b.manager.email }),
      ).rejects.toMatchObject({ response: { code: ApprovalErrorCode.MANAGER_PIN_INVALID } });
    });

    it('a manager without a PIN gets 409 MANAGER_PIN_NOT_SET; a locked manager is refused', async () => {
      const a = await h.cinemaWithManager();
      const approvals = h.ctx.app.get(ManagerApprovalService);
      const self = { id: a.manager.id, role: Role.CINEMA_MANAGER };
      await h.ctx.db.prisma.user.update({
        where: { id: a.manager.id },
        data: { managerPinHash: null },
      });
      await expect(approvals.approve(self, a.cinema.id, { managerPin: PIN })).rejects.toMatchObject(
        { response: { code: ApprovalErrorCode.MANAGER_PIN_NOT_SET } },
      );
      await h.setPin(a.manager.id);
      await h.ctx.db.prisma.user.update({
        where: { id: a.manager.id },
        data: { lockedAt: new Date(NOW), lockedReason: 'Tạm khóa' },
      });
      await expect(approvals.approve(self, a.cinema.id, { managerPin: PIN })).rejects.toMatchObject(
        { response: { code: ApprovalErrorCode.MANAGER_PIN_INVALID } },
      );
    });

    it('five wrong PINs lock the approver out for the window, even with the right PIN', async () => {
      const a = await h.cinemaWithManager();
      const approvals = h.ctx.app.get(ManagerApprovalService);
      const self = { id: a.manager.id, role: Role.CINEMA_MANAGER };
      for (let i = 0; i < 5; i++) {
        await expect(
          approvals.approve(self, a.cinema.id, { managerPin: '000000' }),
        ).rejects.toMatchObject({ response: { code: ApprovalErrorCode.MANAGER_PIN_INVALID } });
      }
      await expect(approvals.approve(self, a.cinema.id, { managerPin: PIN })).rejects.toMatchObject(
        { response: { code: ApprovalErrorCode.TOO_MANY_ATTEMPTS } },
      );
    });

    it('right PINs do not use up the allowance', async () => {
      const a = await h.cinemaWithManager();
      const approvals = h.ctx.app.get(ManagerApprovalService);
      const self = { id: a.manager.id, role: Role.CINEMA_MANAGER };
      for (let i = 0; i < 8; i++) {
        await expect(approvals.approve(self, a.cinema.id, { managerPin: PIN })).resolves.toBe(
          a.manager.id,
        );
      }
    });
  });
});
