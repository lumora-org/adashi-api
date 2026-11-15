import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'crypto';
import { diskStorage } from 'multer';
import { extname, join } from 'path';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { ContributionsService } from './contributions.service';
import {
  DecideContributionDto,
  ReportContributionDto,
  ReverseContributionDto,
} from './dto/contribution.dto';

const UPLOAD_DIR =
  process.env.UPLOAD_DIR ?? join(process.cwd(), 'storage', 'evidence');

@ApiTags('contributions')
@ApiBearerAuth()
@Controller()
export class ContributionsController {
  constructor(private readonly contributionsService: ContributionsService) {}

  @Get('rounds/:roundId/contributions')
  async listForRound(
    @CurrentUser() user: AuthUser,
    @Param('roundId', ParseUUIDPipe) roundId: string,
  ) {
    const data = await this.contributionsService.listForRound(roundId, user);
    return { message: 'Contributions retrieved successfully', data };
  }

  @Get('rounds/:roundId/contribution-report')
  async roundReport(
    @CurrentUser() user: AuthUser,
    @Param('roundId', ParseUUIDPipe) roundId: string,
  ) {
    const data = await this.contributionsService.getRoundReport(roundId, user);
    return { message: 'Contribution report retrieved successfully', data };
  }

  @Post('groups/:groupId/contributions')
  async reportForGroup(
    @CurrentUser() user: AuthUser,
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Body() dto: ReportContributionDto,
  ) {
    const data = await this.contributionsService.reportForGroup(
      groupId,
      user,
      dto,
    );
    return { message: 'Contribution reported successfully', data };
  }

  @Get('contributions/:contributionId')
  async getOne(
    @CurrentUser() user: AuthUser,
    @Param('contributionId', ParseUUIDPipe) contributionId: string,
  ) {
    const data = await this.contributionsService.getOne(contributionId, user);
    return { message: 'Contribution retrieved successfully', data };
  }

  @Get('contributions/:contributionId/events')
  async events(
    @CurrentUser() user: AuthUser,
    @Param('contributionId', ParseUUIDPipe) contributionId: string,
  ) {
    const data = await this.contributionsService.listEvents(
      contributionId,
      user,
    );
    return { message: 'Contribution events retrieved successfully', data };
  }

  @Post('contributions/:contributionId/report')
  async report(
    @CurrentUser() user: AuthUser,
    @Param('contributionId', ParseUUIDPipe) contributionId: string,
    @Body() dto: ReportContributionDto,
  ) {
    const data = await this.contributionsService.report(
      contributionId,
      user,
      dto,
    );
    return { message: 'Contribution reported successfully', data };
  }

  @Post('contributions/:contributionId/evidence')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: UPLOAD_DIR,
        filename: (_req, file, cb) => {
          const safeExt = (extname(file.originalname) || '').toLowerCase();
          cb(null, `${randomUUID()}${safeExt}`);
        },
      }),
      limits: { fileSize: 5 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        const allowed = [
          'image/png',
          'image/jpeg',
          'image/webp',
          'application/pdf',
        ];
        if (allowed.includes(file.mimetype)) {
          cb(null, true);
        } else {
          cb(
            new Error('Only PNG, JPEG, WEBP or PDF evidence files are allowed'),
            false,
          );
        }
      },
    }),
  )
  async evidence(
    @CurrentUser() user: AuthUser,
    @Param('contributionId', ParseUUIDPipe) contributionId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) {
      throw new BadRequestException({
        message: 'Evidence file is required',
        error: 'EVIDENCE_FILE_REQUIRED',
      });
    }
    const data = await this.contributionsService.attachEvidence(
      contributionId,
      user,
      file,
    );
    return { message: 'Evidence attached successfully', data };
  }

  @Get('contributions/:contributionId/evidence')
  async listEvidence(
    @CurrentUser() user: AuthUser,
    @Param('contributionId', ParseUUIDPipe) contributionId: string,
  ) {
    const data = await this.contributionsService.listEvidence(
      contributionId,
      user,
    );
    return { message: 'Evidence retrieved successfully', data };
  }

  @Post('contributions/:contributionId/verify')
  async decide(
    @CurrentUser() user: AuthUser,
    @Param('contributionId', ParseUUIDPipe) contributionId: string,
    @Body() dto: DecideContributionDto,
  ) {
    const data = await this.contributionsService.decide(
      contributionId,
      user,
      dto,
    );
    return { message: 'Contribution decision recorded', data };
  }

  @Post('contributions/:contributionId/reverse')
  async reverse(
    @CurrentUser() user: AuthUser,
    @Param('contributionId', ParseUUIDPipe) contributionId: string,
    @Body() dto: ReverseContributionDto,
  ) {
    const data = await this.contributionsService.reverse(
      contributionId,
      user,
      dto,
    );
    return { message: 'Contribution reversed', data };
  }

  @Get('memberships/:membershipId/contributions')
  async listForMembership(
    @CurrentUser() user: AuthUser,
    @Param('membershipId', ParseUUIDPipe) membershipId: string,
  ) {
    const data = await this.contributionsService.listForMembership(
      membershipId,
      user,
    );
    return { message: 'Contributions retrieved successfully', data };
  }
}
