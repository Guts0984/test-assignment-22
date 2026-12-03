import { Controller, Get, Inject, Param, UseGuards } from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { createZodDto, ZodResponse } from 'nestjs-zod';
import { expenseRecord, type ExpenseRow } from '@kitty/db/records';
import { expenseRecordSchema } from '@kitty/shared/sync/protocol';
import { AuthGuard } from '../../common/auth.guard';
import { apiError } from '../../common/errors';
import { UuidPipe } from '../../common/uuid.pipe';
import { CORE, type Core } from '../../infra/core';
import { GroupMemberGuard } from '../groups/member.guard';

export class ExpenseDto extends createZodDto(expenseRecordSchema) {}

/** Lets a phone that opened a link tell "no access" from "not synced yet". */
@Controller('groups/:groupId/expenses')
@ApiBearerAuth()
@UseGuards(AuthGuard, GroupMemberGuard)
export class ExpensesController {
  constructor(@Inject(CORE) private readonly core: Core) {}

  @Get(':expenseId')
  @ZodResponse({ status: 200, type: ExpenseDto })
  async get(
    @Param('groupId', UuidPipe) groupId: string,
    @Param('expenseId', UuidPipe) expenseId: string,
  ) {
    const [row] = await this.core.db.$queryRaw<ExpenseRow[]>`
      SELECT * FROM expenses WHERE id = ${expenseId}::uuid AND group_id = ${groupId}::uuid`;
    if (!row) throw apiError('EXPENSE_NOT_FOUND');
    return expenseRecord(row);
  }
}
