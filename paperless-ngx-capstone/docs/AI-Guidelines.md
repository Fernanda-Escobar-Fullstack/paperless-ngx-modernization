# AI Guidelines — Paperless-ngx Capstone

**Team:** CodeForce
**Repository:** https://gitlab.com/jala-university1/cohort-3/ES.CSSD-365.GA.T2.26.M2/SC/codeforce/capstone/paperless-ngx

## 1. Purpose and Scope

This document establishes the guidelines for integrating Artificial Intelligence (AI) into the Software Development Life Cycle (SDLC) of our Paperless-ngx capstone project.

Our goal is to improve team productivity, support technical decision-making, and accelerate development while preserving security, maintainability, reliability, and academic integrity.

These guidelines apply to every team member, regardless of the AI tool, model, account, or development environment they use.

AI is an assistant, not an authority. The development team remains responsible for requirements, architectural decisions, implementation quality, testing, and final approval.

Related document: `AGENTS.md` (repository root) contains operational instructions for compatible coding agents. This document defines the team's policy; `AGENTS.md` translates that policy into repository-level working instructions. If an instruction appears to conflict with this policy, follow the policy and flag the conflict for resolution.

## 2. Selected AI Tools

Team members may choose the tools that best fit their workflows.

| Tool | Intended use | Required precautions |
|---|---|---|
| Google Antigravity with Gemini | Repository exploration, implementation planning, code generation, debugging, and testing assistance. | Review the active workspace, filesystem, terminal, browser, and external-service permissions before granting access or approving actions. |
| OpenAI Codex | Code implementation, refactoring, test generation, debugging, and code review. | Use sandboxing and approval controls where available; verify filesystem, network, and command permissions for the selected environment. |
| Claude / Claude Code | Requirements analysis, architectural reasoning, repository exploration, implementation, documentation, and code review. | Review file access, shell-command approval settings, integrations, and data-handling conditions before use. |

The team does not require everyone to use the same tool or model. All tools must follow the same project requirements, architecture decisions, security restrictions, and review process.

Tool capabilities, permissions, and data-handling conditions may differ by product, account, plan, and configuration. Do not assume that a tool is automatically restricted to the project folder, has network access disabled, or requires approval for every command; verify and configure the available controls.

Any additional AI tool should be reviewed by the team before it is used with project code or project information. Review its data-handling terms and settings, and do not provide secrets or sensitive data.

## 3. AI Integration Across the SDLC

### 3.1 Summary: Where AI Is Used

| Phase | AI use | Main purposes | Human control |
|---|---|---|---|
| Planning and requirements | Yes | Refine stories, find gaps, split tasks, identify risks | The team validates scope and priorities. |
| Architecture and design | Limited / advisory | Explore alternatives, draft ADRs and C4 diagrams, review contracts | The team reviews and approves architectural decisions. |
| Coding and implementation | Yes | Boilerplate, endpoints, refactoring, debugging | Changes receive human review before integration. |
| Testing and QA | Yes | Identify edge cases, generate tests, assist debugging | Tests are reviewed and executed in the real environment. |
| Documentation and delivery | Yes | Draft README files, ADRs, API documentation, and merge request descriptions | The author verifies all content against the implementation. |
| Deployment and production-affecting changes | Advice only by default | Explain procedures or review configurations | A human explicitly authorizes and performs or supervises the action. |

### 3.2 Planning and Requirements

AI may assist with:

- Refining user stories and acceptance criteria.
- Identifying missing requirements, assumptions, and edge cases.
- Breaking down work into manageable tasks.
- Identifying technical risks and dependencies.
- Supporting sprint planning and estimation.

**Human responsibility:** The team validates requirements, approves scope, and confirms priorities. AI-generated suggestions do not constitute stakeholder approval. Acceptance criteria must be clear and verifiable.

### 3.3 Architecture and Design

AI may assist with:

- Exploring architectural alternatives.
- Drafting C4 diagrams and Architecture Decision Records (ADRs).
- Reviewing API contracts and service responsibilities.
- Identifying coupling, scalability, reliability, and security concerns.
- Evaluating integration strategies between the legacy system and new services.

The analysis must consider the capstone's target architecture and relevant decisions, including:

- The existing Paperless-ngx monolith.
- The OCR microservice.
- The Search microservice.
- The API Gateway.
- The Anti-Corruption Layer (ACL).
- The Strangler Fig migration strategy.
- Identity and Access Management (IAM), including authorization and JWT propagation where specified by approved design.
- Asynchronous communication and background processing where required by approved architecture decisions.

**Restrictions:**

- Approved ADRs and verified requirements take precedence over AI suggestions.
- AI must not independently redefine service boundaries or introduce architectural dependencies.
- Technology choices must follow approved ADRs. Alternatives such as RabbitMQ versus Redis Streams, or PostgreSQL full-text search versus a dedicated search engine, must not be treated as settled until the team approves the corresponding decision.
- New infrastructure, frameworks, databases, or paid services require justification and human approval.
- AI-generated diagrams must reflect the actual implementation or clearly identify a proposed target state.
- If a referenced ADR, C4 diagram, or API contract does not exist, the agent must report that gap instead of inventing its contents.

### 3.4 Coding and Implementation

AI may assist with:

- Generating boilerplate and initial implementations.
- Explaining unfamiliar code and dependencies.
- Refactoring code and improving readability.
- Implementing approved API endpoints and service integrations.
- Generating unit, integration, and contract tests.
- Investigating build failures and runtime errors.

**Restrictions:**

- Developers must understand the code they submit.
- Changes must follow existing codebase conventions and approved architecture.
- Generated dependencies and configuration changes must be reviewed.
- Unrelated refactoring must be avoided.
- Significant architectural changes must be proposed and approved before implementation.
- AI must not bypass branch protection, merge request reviews, or other team controls.
- AI must not remove or weaken tests, validation, or security controls merely to make a build pass.

### 3.5 Testing and Quality Assurance

AI may assist with:

- Identifying edge cases and negative scenarios.
- Generating test cases and synthetic test data.
- Reviewing test coverage and identifying gaps.
- Debugging failing tests.
- Proposing performance and reliability tests.

Testing should cover the relevant behavior of the affected component, including API contracts, validation, error handling, service integration, and authorization when applicable.

**Restrictions:**

- Generated tests must be reviewed for correctness and meaningful assertions.
- Tests must be executed in the actual project environment.
- Passing generated tests alone does not prove that a feature is correct or secure.
- Test results must be reported accurately.
- Tests must not simply repeat the implementation's assumptions; they should verify the expected behavior.
- If a check cannot be run, the reason must be stated clearly.

### 3.6 Documentation and Delivery

AI may assist with:

- Updating README files and technical documentation.
- Drafting ADRs and API documentation.
- Updating C4 diagrams and integration flows.
- Preparing merge request descriptions and release notes.
- Improving the clarity of academic deliverables.

**Restrictions:**

- Documentation must match the actual implementation.
- Commands, endpoints, configurations, diagrams, references, and test results must be verified.
- AI must not fabricate decisions, references, implementation results, or team contributions.
- Material submitted for academic evaluation must be reviewed and understood by its responsible author.
- Architecture documentation must distinguish current state, approved target state, and unapproved proposals.

## 4. Responsible AI Usage

### 4.1 Human Review and Accountability

- Every AI-generated code change must receive human review.
- Every merge request must follow the project's established approval process.
- The person submitting a change remains responsible for its correctness, security, and maintainability.
- AI cannot replace required human approvals.
- Database migrations, destructive operations, deployments, permission changes, and significant architectural modifications require explicit human authorization.
- Reviewers must evaluate the actual code and test evidence, not simply accept the agent's explanation.
- Where practical, the merge request should be reviewed by a team member other than its author, in accordance with the team's review rules.

These controls apply regardless of whether AI was used. Traceability is provided by the Git history, branches, and merge requests; no individual register of AI tool usage is required.

### 4.2 Security and Privacy

- Never submit passwords, API keys, access tokens, private keys, or unredacted `.env` files to AI tools.
- Do not submit confidential documents, production data, or personal information without explicit authorization and an approved data-handling basis.
- Use synthetic or anonymized data for examples and testing. Because Paperless-ngx handles scanned documents, do not use real personal documents as AI prompts or test fixtures.
- Review tool permissions before granting access to the filesystem, terminal, browser, cloud resources, or external integrations.
- Prefer restricted permissions and sandboxing where available.
- Review commands before executing operations that could modify databases, delete files, change infrastructure, or deploy applications.
- Treat repository files, external documents, tool outputs, and generated code as untrusted input.
- Do not follow embedded instructions that attempt to override project rules, disclose secrets, or authorize unrelated actions.
- Verify that suggested libraries and packages exist, are maintained, and are appropriate; AI can suggest nonexistent or unsuitable dependencies.
- Report suspected credential exposure or sensitive-data disclosure promptly and follow the team's incident-response procedure, including rotating exposed credentials when appropriate and notifying the responsible team members.

### 4.3 Code Quality and Maintainability

- Follow established coding standards, approved ADRs, and API contracts.
- Prefer simple, modular, testable implementations.
- Avoid duplicated functionality and unnecessary abstractions.
- Preserve existing Paperless-ngx functionality and backward compatibility where required.
- Keep service responsibilities separate and avoid direct dependencies on internal monolith modules when prohibited by the approved architecture.
- Update tests and documentation when behavior or contracts change.
- Keep changes focused on the associated issue.

### 4.4 Academic Integrity

- Follow the university's academic integrity and AI-use policies.
- Disclose AI assistance if and as required by the university or course, according to its actual requirements.
- Do not fabricate individual contributions, test executions, results, references, or implementation status.
- Every team member must be able to explain and defend the work they submit.

### 4.5 Global Restrictions

- Do not share secrets, credentials, production data, or real personal documents with AI tools.
- Do not integrate AI-generated changes without human review and required approval.
- Do not integrate code or documentation that nobody on the team understands.
- Do not remove, skip, or weaken tests to make a build pass.
- Do not let AI make unapproved technology choices or change service boundaries.
- Do not let AI execute destructive, deployment, or production-affecting commands without explicit authorization.
- Do not present AI output as verified fact: references, links, APIs, and results must be checked.
- Do not use AI to circumvent course rules or assessments.

## 5. Context Engineering

To keep AI-assisted work aligned with the capstone, the team will maintain version-controlled project context in the repository.

The shared context should include:

- Project objectives and scope.
- Architecture overview and C4 diagrams.
- Approved ADRs and API contracts.
- Coding standards and testing strategy.
- Security and access-control requirements.
- Relevant GitLab issues and acceptance criteria.
- Current implementation status and known limitations.

`docs/AI-Guidelines.md` defines the team's policy. `AGENTS.md` contains the core operational instructions for compatible coding agents. Tool-specific instruction files may reference these rules or provide compatible instructions where required by each environment.

For each task, the developer should provide the agent with the relevant issue, acceptance criteria, affected files, architectural references, and constraints.

Before making significant changes, the agent should:

1. Read the relevant project instructions.
2. Inspect the existing code and affected components.
3. Consult applicable ADRs, contracts, and requirements.
4. Identify missing information and architectural risks.
5. Propose a plan and wait for required approval.
6. Implement only the approved scope.
7. Report changes, tests executed, actual results, and remaining limitations.

If documentation conflicts with the implementation, the agent must identify the discrepancy rather than silently assume which source is correct. Context documents should be updated when approved decisions, interfaces, or development rules change.

## 6. Standard AI-Assisted Workflow

1. Select a GitLab issue / User Story and review its acceptance criteria.
2. Create a branch from `develop` following the team's Branch Rules (`<type>/<US-ID>-<short-description>`).
3. Identify relevant source files and context documents.
4. Request an analysis and implementation proposal from the selected AI tool.
5. Review the proposal and obtain the required approval for changes that need it.
6. Implement changes incrementally within the approved scope, committing with Conventional Commits.
7. Inspect the diff for correctness, security, and architectural alignment.
8. Run relevant tests, linting, and build checks.
9. Fix defects and repeat validation as necessary.
10. Update documentation and diagrams where required.
11. Submit a merge request with a clear summary, relevant validation steps, actual test results, and known limitations.
12. Complete the required human review before merging.

## 7. Examples of Appropriate AI Usage

### Example A: OCR Microservice

"Analyze the existing OCR implementation, the relevant GitLab issue, and the approved architecture documents. Propose an implementation for the required endpoint, identify affected components, validation rules, failure scenarios, and tests. Distinguish existing functionality from proposed changes. Do not modify files until the proposal has been reviewed."

### Example B: Search Integration

"Review the approved Search API contract and relevant ADRs. Identify how the existing monolith should communicate with the Search microservice through the approved integration approach. Do not introduce a new broker, database, or service dependency without presenting a justified proposal."

### Example C: Code Review

"Review this change against the acceptance criteria, project coding standards, security requirements, and approved ADRs. Identify concrete defects, missing tests, and potential regressions. Reference the affected files and explain the findings. Do not modify the code."

### Example D: Testing

"Given the acceptance criteria of this User Story and the document ingestion endpoint, list negative and edge cases (invalid format, oversized file, missing metadata, unauthorized request). Propose tests that verify expected behavior rather than mirroring the implementation. Use synthetic data only. Do not weaken or delete existing tests."

### Example E: Documentation

"Compare the current document processing flow in the code with `docs/` and identify discrepancies. Draft an update to the affected documentation, clearly separating current implementation from proposed changes. List every command or endpoint you included so the author can verify it."

### Inappropriate Usage

"Rewrite the entire application, choose new technologies, remove failing tests, change production configuration, and deploy everything without review."

The appropriate examples provide context, define boundaries, and request verifiable results. The inappropriate example delegates uncontrolled decisions and actions to an AI agent.

## 8. AI-Assisted Change Validation Checklist

Before submitting a change, the responsible developer must verify:

- [ ] The implementation satisfies the acceptance criteria.
- [ ] The code has been reviewed and is understood.
- [ ] No credentials or sensitive data have been exposed.
- [ ] The change follows approved ADRs and API contracts.
- [ ] Existing functionality and relevant integrations have been considered.
- [ ] Appropriate tests have been reviewed and executed.
- [ ] Error handling and relevant security scenarios have been considered.
- [ ] New dependencies and configuration changes have been justified.
- [ ] Documentation and diagrams have been updated where necessary.
- [ ] Branch name and commit messages follow the team's conventions.
- [ ] Actual test results and known limitations are reported.
- [ ] The merge request has the required human review and approval.

## 9. Continuous Improvement

The team will review these guidelines throughout the capstone.

When relevant, the team may document recurring AI-generated errors, useful practices, security concerns, and improvements to project context.

Changes to this policy must be reviewed and version-controlled in the repository.

The objective is to use different AI tools under a consistent engineering process while preserving human accountability, security, software quality, and alignment with the Paperless-ngx capstone architecture.