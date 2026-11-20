// routes/manereja/projects.js
//
// Changes vs previous version:
//   • Import ExpenseItem model
//   • Include expenseItemIds in every project formatter
//   • GET    /:projectId/expense-items          – list linked expense items
//   • POST   /:projectId/expense-items/:id      – link an expense item
//   • DELETE /:projectId/expense-items/:id      – unlink an expense item
//
// All existing routes unchanged.
// ============================================

const express  = require('express');
const router   = express.Router();
const mongoose = require('mongoose');
const Project          = require('../../models/manereja/project');
const Task             = require('../../models/manereja/task');
const SalesItem        = require('../../models/manereja/sales-item');
const { ExpenseItem }  = require('../../models/manereja/expense-item');   
const BusinessProfile  = require('../../models/manereja/business-profile');
const ReportTemplate   = require('../../models/manereja/report-template');
const ReportSubmission = require('../../models/manereja/report-submission');
const { authenticateToken } = require('../../middleware/auth');

// ==========================================
// HELPERS
// ==========================================

/**
 * Full project formatter used by GET / and GET /:projectId.
 * Includes both salesItemIds and expenseItemIds.
 */
function formatProject(project, { creator, lead } = {}) {
  return {
    _id:                project._id.toString(),
    id:                 project._id.toString(),
    name:               project.name,
    description:        project.description,
    businessProfileId:  project.businessProfileId.toString(),
    createdBy:          project.createdBy?._id?.toString()    ?? project.createdBy?.toString(),
    projectLead:        project.projectLead?._id?.toString()  ?? project.projectLead?.toString(),
    status:             project.status,
    priority:           project.priority,
    startDate:          project.startDate,
    endDate:            project.endDate,
    goalDescription:    project.goalDescription,
    goalTargetValue:    project.goalTargetValue,
    goalUnit:           project.goalUnit,
    memberIds:          project.memberIds?.map(id => id.toString()) ?? [],
    totalTasks:         project.totalTasks         ?? 0,
    completedTasks:     project.completedTasks     ?? 0,
    progressPercentage: project.progressPercentage ?? 0,
    totalTaskWeight:    project.totalTaskWeight     ?? 0,
    completedTaskWeight:project.completedTaskWeight ?? 0,
    salesItemIds:       project.salesItemIds        ?? [],
    expenseItemIds:     project.expenseItemIds      ?? [],   // ← new
    coverImageUrl:      project.coverImageUrl       ?? null,
    createdAt:          project.createdAt,
    updatedAt:          project.updatedAt,
    creator: creator ?? (project.createdBy?.name ? {
      id:             project.createdBy._id.toString(),
      name:           project.createdBy.name,
      email:          project.createdBy.email,
      profilePicture: project.createdBy.profilePicture,
    } : null),
    lead: lead ?? (project.projectLead?.name ? {
      id:             project.projectLead._id.toString(),
      name:           project.projectLead.name,
      email:          project.projectLead.email,
      profilePicture: project.projectLead.profilePicture,
    } : null),
  };
}

/** Slim formatter used by list/status/my-projects routes. */
function formatProjectSlim(project) {
  return {
    _id:                project._id.toString(),
    id:                 project._id.toString(),
    name:               project.name,
    description:        project.description,
    businessProfileId:  project.businessProfileId.toString(),
    status:             project.status,
    progressPercentage: project.progressPercentage ?? 0,
    totalTasks:         project.totalTasks          ?? 0,
    completedTasks:     project.completedTasks      ?? 0,
    salesItemIds:       project.salesItemIds         ?? [],
    expenseItemIds:     project.expenseItemIds       ?? [],   // ← new
    coverImageUrl:      project.coverImageUrl        ?? null,
    createdAt:          project.createdAt,
    updatedAt:          project.updatedAt,
  };
}

// ==========================================
// MIDDLEWARE - Verify Profile Access
// ==========================================
const verifyProfileAccess = async (req, res, next) => {
  try {
    const { businessProfileId } = req.query;
    const userId = req.user.id;

    if (!businessProfileId) {
      return res.status(400).json({ success: false, message: 'Business profile ID is required' });
    }

    const profile = await BusinessProfile.findById(businessProfileId);
    if (!profile) {
      return res.status(404).json({ success: false, message: 'Business profile not found' });
    }
    if (!profile.hasAccess(userId)) {
      return res.status(403).json({ success: false, message: 'Unauthorized - No access to this business profile' });
    }

    req.businessProfile = profile;
    next();
  } catch (error) {
    console.error('❌ Error verifying profile access:', error);
    res.status(500).json({ success: false, message: 'Failed to verify profile access', error: error.message });
  }
};

// ==========================================
// GET ALL PROJECTS FOR A BUSINESS PROFILE
// ==========================================
router.get('/', authenticateToken, verifyProfileAccess, async (req, res) => {
  try {
    const { businessProfileId } = req.query;

    console.log('📋 GET /projects  profileId:', businessProfileId);

    const projects = await Project.find({ businessProfileId, isDeleted: false })
      .populate('createdBy',   'name email profilePicture')
      .populate('projectLead', 'name email profilePicture')
      .sort({ updatedAt: -1 })
      .lean();

    res.json({
      success:          true,
      projects:         projects.map(formatProject),
      count:            projects.length,
      businessProfileId,
    });
  } catch (error) {
    console.error('❌ Error fetching projects:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch projects', error: error.message });
  }
});

// ==========================================
// GET PROJECTS BY STATUS
// ==========================================
router.get('/status/:status', authenticateToken, verifyProfileAccess, async (req, res) => {
  try {
    const { businessProfileId } = req.query;
    const { status } = req.params;

    const validStatuses = ['draft', 'active', 'completed', 'on-hold', 'cancelled'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status. Must be one of: ${validStatuses.join(', ')}`,
      });
    }

    const projects = await Project.find({ businessProfileId, status, isDeleted: false })
      .populate('createdBy',   'name email profilePicture')
      .populate('projectLead', 'name email profilePicture')
      .sort({ updatedAt: -1 })
      .lean();

    res.json({
      success:          true,
      projects:         projects.map(p => ({
        ...formatProjectSlim(p),
        creator: p.createdBy?.name ? {
          id:    p.createdBy._id.toString(),
          name:  p.createdBy.name,
          email: p.createdBy.email,
        } : null,
      })),
      count:            projects.length,
      status,
      businessProfileId,
    });
  } catch (error) {
    console.error('❌ Error fetching projects by status:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch projects', error: error.message });
  }
});

// ==========================================
// SALES-ITEM ROUTES (unchanged)
// ==========================================

router.get('/:projectId/sales-items', authenticateToken, async (req, res) => {
  try {
    const { projectId } = req.params;
    const project = await Project.findById(projectId).lean();
    if (!project || project.isDeleted) {
      return res.status(404).json({ success: false, message: 'Project not found' });
    }
    const profile = await BusinessProfile.findById(project.businessProfileId);
    if (!profile || !profile.hasAccess(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }
    if (!project.salesItemIds?.length) {
      return res.json({ success: true, salesItems: [], count: 0 });
    }
    const salesItems = await SalesItem.find({ _id: { $in: project.salesItemIds } }).lean();
    res.json({ success: true, salesItems, count: salesItems.length, projectId });
  } catch (error) {
    console.error('❌ Error fetching project sales items:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch sales items', error: error.message });
  }
});

router.post('/:projectId/sales-items/:salesItemId', authenticateToken, async (req, res) => {
  try {
    const { projectId, salesItemId } = req.params;
    const project = await Project.findById(projectId);
    if (!project || project.isDeleted) {
      return res.status(404).json({ success: false, message: 'Project not found' });
    }
    const profile = await BusinessProfile.findById(project.businessProfileId);
    if (!profile || !profile.hasAccess(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }
    const salesItem = await SalesItem.findById(salesItemId).lean();
    if (!salesItem) {
      return res.status(404).json({ success: false, message: 'Sales item not found' });
    }
    if (project.salesItemIds?.includes(salesItemId)) {
      return res.status(409).json({ success: false, message: 'Sales item already linked to this project' });
    }
    project.salesItemIds = [...(project.salesItemIds || []), salesItemId];
    await project.save();
    res.json({ success: true, message: 'Sales item linked to project', projectId, salesItemId, totalLinked: project.salesItemIds.length });
  } catch (error) {
    console.error('❌ Error linking sales item:', error);
    res.status(500).json({ success: false, message: 'Failed to link sales item', error: error.message });
  }
});

router.delete('/:projectId/sales-items/:salesItemId', authenticateToken, async (req, res) => {
  try {
    const { projectId, salesItemId } = req.params;
    const project = await Project.findById(projectId);
    if (!project || project.isDeleted) {
      return res.status(404).json({ success: false, message: 'Project not found' });
    }
    const profile = await BusinessProfile.findById(project.businessProfileId);
    if (!profile || !profile.hasAccess(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }
    if (!project.salesItemIds?.includes(salesItemId)) {
      return res.status(404).json({ success: false, message: 'Sales item not linked to this project' });
    }
    project.salesItemIds = project.salesItemIds.filter(id => id !== salesItemId);
    await project.save();
    res.json({ success: true, message: 'Sales item unlinked from project', projectId, salesItemId, totalLinked: project.salesItemIds.length });
  } catch (error) {
    console.error('❌ Error unlinking sales item:', error);
    res.status(500).json({ success: false, message: 'Failed to unlink sales item', error: error.message });
  }
});

// ==========================================
// EXPENSE-ITEM ROUTES  ← new section
// ==========================================

/**
 * GET /:projectId/expense-items
 * Returns all ExpenseItem documents linked to a project.
 */
router.get('/:projectId/expense-items', authenticateToken, async (req, res) => {
  try {
    const { projectId } = req.params;

    const project = await Project.findById(projectId).lean();
    if (!project || project.isDeleted) {
      return res.status(404).json({ success: false, message: 'Project not found' });
    }

    const profile = await BusinessProfile.findById(project.businessProfileId);
    if (!profile || !profile.hasAccess(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    if (!project.expenseItemIds?.length) {
      return res.json({ success: true, expenseItems: [], count: 0, projectId });
    }

    const expenseItems = await ExpenseItem
      .find({ _id: { $in: project.expenseItemIds } })
      .lean();

    res.json({
      success:      true,
      expenseItems,
      count:        expenseItems.length,
      projectId,
    });
  } catch (error) {
    console.error('❌ Error fetching project expense items:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch expense items', error: error.message });
  }
});

/**
 * POST /:projectId/expense-items/:expenseItemId
 * Links an existing ExpenseItem to a project.
 */
router.post('/:projectId/expense-items/:expenseItemId', authenticateToken, async (req, res) => {
  try {
    const { projectId, expenseItemId } = req.params;

    const project = await Project.findById(projectId);
    if (!project || project.isDeleted) {
      return res.status(404).json({ success: false, message: 'Project not found' });
    }

    const profile = await BusinessProfile.findById(project.businessProfileId);
    if (!profile || !profile.hasAccess(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    // Verify the expense item exists
    const expenseItem = await ExpenseItem.findById(expenseItemId).lean();
    if (!expenseItem) {
      return res.status(404).json({ success: false, message: 'Expense item not found' });
    }

    // Avoid duplicates
    if (project.expenseItemIds?.includes(expenseItemId)) {
      return res.status(409).json({ success: false, message: 'Expense item already linked to this project' });
    }

    project.expenseItemIds = [...(project.expenseItemIds || []), expenseItemId];
    await project.save();

    res.json({
      success:     true,
      message:     'Expense item linked to project',
      projectId,
      expenseItemId,
      totalLinked: project.expenseItemIds.length,
    });
  } catch (error) {
    console.error('❌ Error linking expense item:', error);
    res.status(500).json({ success: false, message: 'Failed to link expense item', error: error.message });
  }
});

/**
 * DELETE /:projectId/expense-items/:expenseItemId
 * Unlinks an ExpenseItem from a project.
 */
router.delete('/:projectId/expense-items/:expenseItemId', authenticateToken, async (req, res) => {
  try {
    const { projectId, expenseItemId } = req.params;

    const project = await Project.findById(projectId);
    if (!project || project.isDeleted) {
      return res.status(404).json({ success: false, message: 'Project not found' });
    }

    const profile = await BusinessProfile.findById(project.businessProfileId);
    if (!profile || !profile.hasAccess(req.user.id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized' });
    }

    if (!project.expenseItemIds?.includes(expenseItemId)) {
      return res.status(404).json({ success: false, message: 'Expense item not linked to this project' });
    }

    project.expenseItemIds = project.expenseItemIds.filter(id => id !== expenseItemId);
    await project.save();

    res.json({
      success:     true,
      message:     'Expense item unlinked from project',
      projectId,
      expenseItemId,
      totalLinked: project.expenseItemIds.length,
    });
  } catch (error) {
    console.error('❌ Error unlinking expense item:', error);
    res.status(500).json({ success: false, message: 'Failed to unlink expense item', error: error.message });
  }
});

// ==========================================
// COPY PROJECT TO ANOTHER PROFILE
// ==========================================
router.post('/:projectId/copy', authenticateToken, async (req, res) => {
  const userId = req.user.id;

  const {
    targetProfileId,
    copyTasks       = true,
    copyTemplates   = false,
    copySubmissions = false,
    newName,
  } = req.body;

  if (!targetProfileId) {
    return res.status(400).json({ success: false, message: 'targetProfileId is required' });
  }

  const targetProfile = await BusinessProfile.findById(targetProfileId);
  if (!targetProfile) {
    return res.status(404).json({ success: false, message: 'Target profile not found' });
  }

  const isOwner  = targetProfile.ownerId.toString() === userId;
  const isMember = targetProfile.members && targetProfile.members.has(userId);

  if (!isOwner && !isMember) {
    return res.status(403).json({
      success: false,
      code:    'ACCESS_REQUEST_REQUIRED',
      message: 'You do not have access to this profile. Send a data access request to the profile owner.',
      hint:    'POST /api/data-access-requests',
    });
  }

  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const sourceProject = await Project.findById(req.params.projectId);
    if (!sourceProject || sourceProject.isDeleted) throw new Error('Project not found');

    const sourceProfile = await BusinessProfile.findById(sourceProject.businessProfileId);
    if (!sourceProfile)              throw new Error('Source business profile not found');
    if (!sourceProfile.hasAccess(userId)) throw new Error('No access to the source profile');

    const taskIdMap     = new Map();
    const templateIdMap = new Map();

    // 3a. Copy project — carry both salesItemIds and expenseItemIds as-is
    //     (they reference shared catalogue items, not copies)
    const newProject = await Project.create([{
      ...sourceProject.toObject(),
      _id:                 new mongoose.Types.ObjectId(),
      name:                newName || `${sourceProject.name} (Copy)`,
      businessProfileId:   targetProfileId,
      createdBy:           userId,
      projectLead:         userId,
      memberIds:           [],
      totalTasks:          0,
      completedTasks:      0,
      progressPercentage:  0,
      totalTaskWeight:     0,
      completedTaskWeight: 0,
      actualSpent:         undefined,
      actualCompletionDate:undefined,
      status:              'draft',
      isDeleted:           false,
      createdAt:           new Date(),
      updatedAt:           new Date(),
    }], { session });

    // 3b. Copy tasks
    if (copyTasks) {
      const sourceTasks = await Task.find({ projectId: sourceProject._id, isDeleted: false });

      for (const task of sourceTasks) {
        const newTaskId = new mongoose.Types.ObjectId();
        taskIdMap.set(task._id.toString(), newTaskId.toString());

        await Task.create([{
          ...task.toObject(),
          _id:                newTaskId,
          projectId:          newProject[0]._id,
          businessProfileId:  targetProfileId,
          assignedTo:         [],
          status:             'todo',
          progressPercentage: 0,
          progressNotes:      undefined,
          actualStartTime:    undefined,
          actualEndTime:      undefined,
          actualTimeSpent:    undefined,
          activeSessions:     [],
          completedSessions:  [],
          workLocation:       undefined,
          reviewedBy:         undefined,
          completedAt:        undefined,
          isDeleted:          false,
          createdAt:          new Date(),
          updatedAt:          new Date(),
        }], { session });
      }

      await Project.findByIdAndUpdate(newProject[0]._id, { totalTasks: sourceTasks.length }, { session });
    }

    // 3c. Copy templates
    if (copyTemplates || copySubmissions) {
      const sourceTemplates = await ReportTemplate.find({ projectId: sourceProject._id, isDeleted: false });

      for (const template of sourceTemplates) {
        const newTemplateId = new mongoose.Types.ObjectId();
        templateIdMap.set(template._id.toString(), newTemplateId.toString());

        await ReportTemplate.create([{
          ...template.toObject(),
          _id:               newTemplateId,
          projectId:         newProject[0]._id,
          businessProfileId: targetProfileId,
          createdBy:         userId,
          alarms:            template.alarms || [],
          createdAt:         new Date(),
          updatedAt:         new Date(),
        }], { session });
      }
    }

    // 3d. Copy submissions
    let submissionsCopied = 0;
    if (copySubmissions) {
      const sourceSubmissions = await ReportSubmission.find({ projectId: sourceProject._id }).sort({ createdAt: 1 });

      for (const sub of sourceSubmissions) {
        const newTemplateId = templateIdMap.get(sub.templateId?.toString());
        const newTaskId     = taskIdMap.get(sub.taskId?.toString());
        if (!newTemplateId || !newTaskId) continue;

        await ReportSubmission.create([{
          ...sub.toObject(),
          _id:               new mongoose.Types.ObjectId(),
          projectId:         newProject[0]._id,
          businessProfileId: targetProfileId,
          templateId:        newTemplateId,
          taskId:            newTaskId,
          createdAt:         new Date(),
          updatedAt:         new Date(),
        }], { session });

        submissionsCopied++;
      }
    }

    await session.commitTransaction();

    res.status(201).json({
      success: true,
      project: newProject[0],
      summary: {
        tasksCopied:       taskIdMap.size,
        templatesCopied:   templateIdMap.size,
        submissionsCopied,
      },
    });
  } catch (error) {
    await session.abortTransaction();
    res.status(400).json({ success: false, message: error.message });
  } finally {
    session.endSession();
  }
});

// ==========================================
// GET USER'S PROJECTS (where user is member)
// ==========================================
router.get('/user/my-projects', authenticateToken, verifyProfileAccess, async (req, res) => {
  try {
    const { businessProfileId } = req.query;
    const userId = req.user.id;

    const projects = await Project.find({
      businessProfileId,
      isDeleted: false,
      $or: [{ createdBy: userId }, { projectLead: userId }, { memberIds: userId }],
    })
      .populate('createdBy',   'name email profilePicture')
      .populate('projectLead', 'name email profilePicture')
      .sort({ updatedAt: -1 })
      .lean();

    const formatted = projects.map(p => ({
      ...formatProjectSlim(p),
      role: p.createdBy?.toString()    === userId ? 'creator'
          : p.projectLead?.toString()  === userId ? 'lead'
          : 'member',
    }));

    res.json({ success: true, projects: formatted, count: formatted.length, userId, businessProfileId });
  } catch (error) {
    console.error('❌ Error fetching user projects:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch user projects', error: error.message });
  }
});

// ==========================================
// GET PROJECT STATISTICS
// ==========================================
router.get('/stats/overview', authenticateToken, verifyProfileAccess, async (req, res) => {
  try {
    const { businessProfileId } = req.query;

    const [totalProjects, activeProjects, completedProjects, draftProjects, onHoldProjects] =
      await Promise.all([
        Project.countDocuments({ businessProfileId, isDeleted: false }),
        Project.countDocuments({ businessProfileId, status: 'active',    isDeleted: false }),
        Project.countDocuments({ businessProfileId, status: 'completed', isDeleted: false }),
        Project.countDocuments({ businessProfileId, status: 'draft',     isDeleted: false }),
        Project.countDocuments({ businessProfileId, status: 'on-hold',   isDeleted: false }),
      ]);

    const allProjects = await Project.find({ businessProfileId, isDeleted: false })
      .select('totalTasks completedTasks')
      .lean();

    const totalTasks     = allProjects.reduce((s, p) => s + (p.totalTasks     ?? 0), 0);
    const completedTasks = allProjects.reduce((s, p) => s + (p.completedTasks ?? 0), 0);

    res.json({
      success: true,
      stats: {
        totalProjects,
        activeProjects,
        completedProjects,
        draftProjects,
        onHoldProjects,
        totalTasks,
        completedTasks,
        overallProgress: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0,
        businessProfileId,
      },
    });
  } catch (error) {
    console.error('❌ Error fetching project statistics:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch project statistics', error: error.message });
  }
});

// ==========================================
// GET SINGLE PROJECT BY ID
// ==========================================
router.get('/:projectId', authenticateToken, async (req, res) => {
  try {
    const { projectId } = req.params;
    const userId = req.user.id;

    const project = await Project.findById(projectId)
      .populate('createdBy',   'name email profilePicture')
      .populate('projectLead', 'name email profilePicture')
      .lean();

    if (!project)           return res.status(404).json({ success: false, message: 'Project not found' });
    if (project.isDeleted)  return res.status(404).json({ success: false, message: 'Project has been deleted' });

    const profile = await BusinessProfile.findById(project.businessProfileId);
    if (!profile)                        return res.status(404).json({ success: false, message: 'Business profile not found' });
    if (!profile.hasAccess(userId))      return res.status(403).json({ success: false, message: 'Unauthorized - No access to this project' });

    const [taskCount, completedTaskCount] = await Promise.all([
      Task.countDocuments({ projectId, isDeleted: false }),
      Task.countDocuments({ projectId, isDeleted: false, status: 'completed' }),
    ]);

    res.json({
      success: true,
      project: {
        ...formatProject(project),
        totalTasks:     taskCount,
        completedTasks: completedTaskCount,
      },
    });
  } catch (error) {
    console.error('❌ Error fetching project:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch project', error: error.message });
  }
});

module.exports = router;