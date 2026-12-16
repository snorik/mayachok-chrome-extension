import { cashTool, allocationTool } from '../tools/local-tools.ts';
import { researchTool } from '../tools/research.ts';
import { tool, getFundsTool, getFundDetailsTool } from '../dialogue/intent.ts';
import { conditionalTool } from '../tools/conditional-tool.ts';
import { historicalTool } from '../tools/historical-tool.ts';
import { historicalPeriodTool } from '../tools/historical-period-tool.ts';
import { sequenceTool } from '../tools/sequence-tool.ts';
import { expensesTool } from '../tools/expenses-tool.ts';
import { marketTool } from '../tools/market-tool.ts';
import { payoutSearchTool } from '../tools/payout-search.ts';
import { groupsTool } from '../tools/groups-tool.ts';
import { companyTool } from '../tools/company-tool.ts';
import { namedComparisonTool, overlapTool } from '../tools/named-comparison-tool.ts';
import { educationTool } from '../tools/education-tool.ts';

export const tools = [
  tool,
  getFundsTool,
  getFundDetailsTool,
  conditionalTool,
  historicalTool,
  historicalPeriodTool,
  sequenceTool,
  expensesTool,
  marketTool,
  payoutSearchTool,
  groupsTool,
  companyTool,
  namedComparisonTool,
  overlapTool,
  educationTool,
  cashTool,
  allocationTool,
  researchTool,
];
