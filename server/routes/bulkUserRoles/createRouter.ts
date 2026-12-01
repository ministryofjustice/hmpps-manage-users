import { Request, Response, Router } from 'express'
import multer from 'multer'
import { Role } from 'manageUsersApiClient'
import { Services } from '../../services'
import paths from '../paths'
import config from '../../config'
import logger from '../../../logger'
import AuthRole from '../../interfaces/authRole'
import authRoleGuardMiddleware from '../../middleware/route/authRoleGuardMiddleware'
import { csrfProtection } from '../../middleware/setUpCsrf'
import { FormError } from '../../interfaces/formError'
import {
  bodyFromFlash,
  flashBody,
  flashErrors,
  formErrorsFromFlash,
  validateFormOrRedirect,
} from '../../middleware/route/formMiddleware'
import { EventType } from '../audit'
import { CsvValidationError } from '../../services/bulkUserRolesService'
import { BulkUserRolesRequestSession, BulkUserRolesSummary } from './types'
import { validateJiraReference, validateSelectedRoles } from '../../presentation/validation/bulkUserRolesValidation'
import RolesService from '../../services/rolesService'
import { HmppsUser } from '../../interfaces/hmppsUser'

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB
    files: 1,
  },
})

interface RoleOption {
  text: string
  value: string
}

const getOrCreateRequestSession = (req: {
  session: { bulkUserRolesRequest?: BulkUserRolesRequestSession }
}): BulkUserRolesRequestSession => {
  if (req.session.bulkUserRolesRequest === undefined) {
    req.session.bulkUserRolesRequest = {}
  }
  return req.session.bulkUserRolesRequest
}

const validateAllFieldsPresent = (details: BulkUserRolesRequestSession | undefined): FormError[] => {
  const errors: FormError[] = []

  if (!details?.jiraReference) {
    errors.push({ text: 'Jira reference is required', href: '#change-jira-ref' })
  }
  if (!details?.totalNumberOfUsers) {
    errors.push({ text: 'Users ids required', href: '#change-users-ref' })
  }
  if (!details?.roles || details.roles.length === 0) {
    errors.push({ text: 'Roles is required', href: '#change-roles-ref' })
  }
  if (!details?.usersFile?.data || details.usersFile.data.length === 0) {
    errors.push({ text: 'Upload file is required', href: '#change-users-ref' })
  }

  return errors
}

interface CompleteBulkUserRolesRequest {
  jiraReference: string
  roles: string[]
  totalNumberOfUsers: number
  usersFile: { filename: string; data: string }
}

const hasAllInputs = (details: BulkUserRolesRequestSession | undefined): details is CompleteBulkUserRolesRequest =>
  validateAllFieldsPresent(details).length === 0

const getSummary = (details: BulkUserRolesRequestSession | undefined, requestedBy: string): BulkUserRolesSummary => {
  const totalUsers = details?.totalNumberOfUsers || 0
  const totalRoles = details?.roles?.length || 0

  return {
    requestedBy,
    jiraReference: details?.jiraReference || 'N/A',
    roles: details?.roles || [],
    uploadFile: details?.usersFile?.filename || 'N/A',
    totalNumberOfUsers: totalUsers,
    totalAssignments: totalUsers * totalRoles,
  }
}

const getSelectedRolesFromBody = (body: { selectedRoles?: string | string[] }): string[] => {
  const { selectedRoles } = body || {}
  if (selectedRoles === undefined) return []
  return Array.isArray(selectedRoles) ? selectedRoles : [selectedRoles]
}

const getRoleOptions = async (rolesService: RolesService, user: HmppsUser): Promise<RoleOption[]> => {
  const roles: Role[] = await rolesService.getAssignableRoles(user)
  return roles.map(r => ({ text: r.roleName, value: r.roleCode }))
}

export default (services: Services): Router => {
  const router = Router()
  const { auditService, bulkUserRolesService, rolesService } = services

  router.use(authRoleGuardMiddleware([AuthRole.MANAGE_USER_BULK_JOBS]))

  router.get('/', (req, res) => {
    const details = getOrCreateRequestSession(req)
    const errors = formErrorsFromFlash(req)
    const body = bodyFromFlash<{ jiraReference?: string }>(req)

    return res.render('pages/bulkUserRoles/createRequest', {
      details: { ...details, ...body },
      errors,
      jiraReferenceUrl: paths.bulkUserRoles.create.jiraReference.pattern,
    })
  })

  router.post(
    '/jira-reference',
    validateFormOrRedirect(validateJiraReference, () => paths.bulkUserRoles.create.root.pattern),
    (req, res) => {
      const details = getOrCreateRequestSession(req)
      details.jiraReference = req.body.jiraReference.trim()

      return res.redirect(
        hasAllInputs(details)
          ? paths.bulkUserRoles.create.summary.pattern
          : paths.bulkUserRoles.create.selectRoles.pattern,
      )
    },
  )

  router.get('/select-roles', async (req, res) => {
    const details = getOrCreateRequestSession(req)
    const errors = formErrorsFromFlash(req)
    const body = bodyFromFlash<{ selectedRoles?: string[] }>(req)
    const rolesList = await getRoleOptions(rolesService, res.locals.user)
    const selectedRoles = body.selectedRoles ?? details.roles ?? []

    return res.render('pages/bulkUserRoles/selectRoles', {
      rolesList,
      selectedRoles,
      errors,
      maxSelections: config.app.maxBulkRolesSelection,
      selectRolesUrl: paths.bulkUserRoles.create.selectRoles.pattern,
      backUrl: paths.bulkUserRoles.create.root.pattern,
    })
  })

  router.post('/select-roles', async (req, res) => {
    const details = getOrCreateRequestSession(req)
    const rolesList = await getRoleOptions(rolesService, res.locals.user)
    const selectedRoles = getSelectedRolesFromBody(req.body)
    const errors = validateSelectedRoles(selectedRoles, rolesList, config.app.maxBulkRolesSelection)

    if (errors.length > 0) {
      const validSelections = selectedRoles.filter(s => rolesList.some(r => s === r.value))
      flashBody(req, { selectedRoles: validSelections })
      flashErrors(req, errors)
      return res.redirect(paths.bulkUserRoles.create.selectRoles.pattern)
    }

    details.roles = selectedRoles

    return res.redirect(
      hasAllInputs(details)
        ? paths.bulkUserRoles.create.summary.pattern
        : paths.bulkUserRoles.create.uploadUsers.pattern,
    )
  })

  router.get('/upload-users', (req, res) => {
    getOrCreateRequestSession(req)
    const errors = formErrorsFromFlash(req)
    return res.render('pages/bulkUserRoles/uploadUsersCsv', {
      errors,
      uploadUsersUrl: paths.bulkUserRoles.create.uploadUsers.pattern,
      backUrl: paths.bulkUserRoles.create.selectRoles.pattern,
    })
  })

  const redirectToFileUpload = (req: Request, text: string, res: Response) => {
    flashErrors(req, [{ text, href: '#upload-users-file' }])
    return res.redirect(paths.bulkUserRoles.create.uploadUsers.pattern)
  }

  router.post('/upload-users', upload.single('file'), csrfProtection, async (req, res) => {
    const details = getOrCreateRequestSession(req)
    try {
      if (!req.file) {
        return redirectToFileUpload(req, 'file is required but was null', res)
      }
      const uploadedFile = req.file
      details.totalNumberOfUsers = await bulkUserRolesService.countAndValidateUsersCsv(uploadedFile)
      details.usersFile = { filename: uploadedFile.originalname, data: uploadedFile.buffer.toString('base64') }
      return res.redirect(paths.bulkUserRoles.create.summary.pattern)
    } catch (err) {
      if (err instanceof CsvValidationError) {
        return redirectToFileUpload(req, err.message, res)
      }
      throw err
    }
  })

  router.get('/summary', (req, res) => {
    const details = getOrCreateRequestSession(req)
    const errors = validateAllFieldsPresent(details)
    const submitRequestError = formErrorsFromFlash(req)
    const summary = getSummary(details, res.locals.user.username)

    return res.render('pages/bulkUserRoles/summary', {
      summary,
      errors: errors.length > 0 ? errors : undefined,
      submitRequestError: submitRequestError.length > 0 ? submitRequestError : undefined,
      submitUrl: paths.bulkUserRoles.create.submit.pattern,
      changeJiraReferenceUrl: paths.bulkUserRoles.create.root.pattern,
      changeRolesUrl: paths.bulkUserRoles.create.selectRoles.pattern,
      changeUploadFileUrl: paths.bulkUserRoles.create.uploadUsers.pattern,
    })
  })

  router.post('/submit', async (req, res) => {
    const details = getOrCreateRequestSession(req)
    const { username, token } = res.locals.user

    if (!hasAllInputs(details)) {
      return res.redirect(paths.bulkUserRoles.create.summary.pattern)
    }

    const { jiraReference, roles, usersFile } = details
    const usersCsv = { buffer: Buffer.from(usersFile.data, 'base64'), originalname: usersFile.filename }
    const targetUsers = await bulkUserRolesService.getUserIdsFromCsv(usersCsv)

    // The whole multi-page journey is audited as a single business action, with the submitted data in the details.
    // targetUsers is sent in full, so very large files can exceed the 256 KiB (262,144 byte) SQS audit message limit.
    // Each username costs its length + 5 bytes in the message, on top of ~500-650 bytes of fixed content (more with a
    // long Jira reference or filename). Roughly, the audit message overflows at about:
    //   - 17,000 users with 10 character usernames
    //   - 15,000 users with 12 character usernames
    //   - 7,500 users with 30 character usernames (the NOMIS maximum)
    // The SUCCESS and FAILURE events are a little larger than ATTEMPT (job id / failure reason), so overflow slightly
    // sooner. When that happens the audit error is logged and the job is still submitted, so the audit trail will be
    // missing the request-level events (the API's own per-item events are unaffected).
    const requestDetails = {
      jiraReference,
      roles,
      usersCsv: usersFile.filename,
      totalNumberOfUsers: targetUsers.length,
      targetUsers,
    }
    const correlationId = crypto.randomUUID()
    // A failure to record an audit event is logged but never changes what the user sees, or stops the job being
    // submitted (or leaves the request in the session, which would let them submit a duplicate job).
    const audit = async (what: EventType, extraDetails?: object) => {
      try {
        await auditService.logAuditEvent({
          what,
          who: username,
          subjectType: 'NOT_APPLICABLE',
          correlationId,
          details: { ...requestDetails, ...extraDetails },
        })
      } catch (auditError) {
        logger.error(`failed to record ${what} audit event, correlationId ${correlationId}`, auditError)
      }
    }

    await audit(EventType.CREATE_BULK_USER_ROLE_ASSIGNMENT_ATTEMPT)

    let jobId: string
    try {
      const response = await bulkUserRolesService.submitBulkUserRoleAdditionsJob(token, jiraReference, roles, usersCsv)
      jobId = response.id
    } catch (err) {
      logger.error('submit bulk user roles request unsuccessful', err)
      await audit(EventType.CREATE_BULK_USER_ROLE_ASSIGNMENT_FAILURE, {
        failureReason: err instanceof Error ? err.message : String(err),
      })
      flashErrors(req, [{ text: 'Internal Server Error' }])
      return res.redirect(paths.bulkUserRoles.create.summary.pattern)
    }

    delete req.session.bulkUserRolesRequest
    await audit(EventType.CREATE_BULK_USER_ROLE_ASSIGNMENT_SUCCESS, { bulkUserJobId: jobId })

    return res.render('pages/bulkUserRoles/confirmation', {
      jiraReference,
      viewRequestsUrl: paths.bulkUserRoles.view.list.pattern,
    })
  })

  return router
}
