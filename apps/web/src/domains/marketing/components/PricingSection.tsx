import { Link } from 'react-router-dom';
import { ArrowUpRight, Check, ChevronDown } from 'lucide-react';
import { buttonVariants } from '@/shared/components/ui/button';
import { trackMarketingEvent } from '@/platform/analytics/marketing';
import { buildPlanSignupHref } from '../lib/submit-system';
import {
  MarketingEnterpriseDemoLink,
  MarketingSubmitSystemLink,
} from './MarketingTrackedLinks';

const outline = buttonVariants({ variant: 'outline' });
const primary = buttonVariants();

const plans = [
  {
    id: 'trial',
    name: 'Trial',
    description: 'Check how the EU AI Act may apply to one system.',
    price: 'Free',
    billing: 'No account required',
    priceNote: 'One classification',
    features: [
      'EU AI Act questionnaire',
      'Preliminary classification',
      'Next steps for your system',
    ],
    scope: 'One AI system',
    work: 'You answer the questionnaire.',
    outcome: 'A preliminary classification and next steps.',
  },
  {
    id: 'pro',
    name: 'Pro workspace',
    description: 'Manage evidence and approvals with your team.',
    price: '€149',
    billing: 'Per workspace per month',
    annual: '€1,490 per year',
    features: [
      'EU AI Act documentation package',
      'Evidence and version history',
      'Review, approval and PDF export',
    ],
    scope: 'One workspace',
    work: 'Your team prepares and reviews the documents.',
    outcome: 'A documentation package with evidence and approval history.',
  },
  {
    id: 'assisted',
    name: 'Done-for-you',
    description: 'Prepare your documentation with our team.',
    price: 'From €2,500',
    billing: 'One-time fee',
    priceNote: 'Standard package',
    scope: 'One system or a portfolio',
    work: 'You supply system details and evidence. We prepare the package together.',
    outcome: 'A documentation package tailored to the agreed scope.',
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    description: 'Coordinate reviews across business units.',
    price: 'Custom pricing',
    billing: 'Based on your requirements',
    priceNote: 'For larger teams',
    features: [
      'Multiple workspaces',
      'Migration support',
      'Custom review workflows',
    ],
    scope: 'Multiple workspaces',
    work: 'Your teams manage reviews with our implementation support.',
    outcome: 'A workspace setup tailored to your review process.',
  },
] as const;

type PlanId = (typeof plans)[number]['id'];

function PlanAction({ id }: { id: PlanId }) {
  const openSignup = import.meta.env.VITE_SIGNUP_MODE === 'open';
  switch (id) {
    case 'trial':
      return (
        <Link
          className={outline}
          to="/eu-ai-act-checker?source=pricing_starter"
          onClick={() =>
            trackMarketingEvent('marketing_submit_cta_clicked', {
              package_interest: 'starter',
              source: 'pricing_starter',
            })
          }
        >
          Start classification
        </Link>
      );
    case 'pro':
      return openSignup ? (
        <Link
          className={primary}
          to={buildPlanSignupHref('pro')}
          onClick={() =>
            trackMarketingEvent('marketing_submit_cta_clicked', {
              package_interest: 'professional',
              source: 'pricing_professional',
            })
          }
        >
          Start Pro workspace
        </Link>
      ) : (
        <MarketingSubmitSystemLink
          className={primary}
          source="pricing_professional"
          packageInterest="professional"
        >
          Request Pro access
        </MarketingSubmitSystemLink>
      );
    case 'assisted':
      return (
        <MarketingSubmitSystemLink
          className={outline}
          source="done_for_you"
          packageInterest="enterprise"
        >
          Request assisted setup
        </MarketingSubmitSystemLink>
      );
    case 'enterprise':
      return (
        <MarketingEnterpriseDemoLink
          className={outline}
          source="pricing_enterprise"
        >
          Discuss your workflow <ArrowUpRight size={16} aria-hidden />
        </MarketingEnterpriseDemoLink>
      );
  }
}

function PlanComparison() {
  return (
    <details className="ndx-plan-comparison">
      <summary>
        Compare plans <ChevronDown size={18} aria-hidden />
      </summary>
      <div className="ndx-comparison">
        <table aria-label="Pricing and responsibilities by plan">
          <thead>
            <tr>
              <th scope="col">Plan</th>
              <th scope="col">Scope</th>
              <th scope="col">Who does the work?</th>
              <th scope="col">What you get</th>
              <th scope="col">Cost</th>
            </tr>
          </thead>
          <tbody>
            {plans.map((plan) => (
              <tr key={plan.id}>
                <th scope="row">{plan.name}</th>
                <td data-label="Scope">{plan.scope}</td>
                <td data-label="Who does the work?">{plan.work}</td>
                <td data-label="What you get">{plan.outcome}</td>
                <td data-label="Cost">
                  <span>
                    {plan.price}
                    <br />
                    {plan.billing}
                    {plan.id === 'pro' && (
                      <>
                        <br />
                        {plan.annual}
                      </>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function PricingSection({
  standalone = false,
}: {
  standalone?: boolean;
}) {
  const Heading = standalone ? 'h1' : 'h2';
  const openSignup = import.meta.env.VITE_SIGNUP_MODE === 'open';

  return (
    <section
      id="pricing"
      className="hz-pricing-blueprint"
      aria-labelledby="pricing-title"
    >
      <div className="hz-marketing-container">
        <Heading
          id="pricing-title"
          className="text-3xl font-semibold tracking-tight sm:text-4xl"
        >
          Pricing
        </Heading>
        <div className="ndx-plans">
          {plans.map((plan) => (
            <article
              key={plan.id}
              aria-labelledby={plan.id + '-plan'}
              data-plan={plan.id}
            >
              <div className="ndx-plan-heading">
                <h3 id={plan.id + '-plan'}>{plan.name}</h3>
                {plan.id === 'pro' && <span>Recommended</span>}
              </div>
              <p>{plan.description}</p>
              <div className="ndx-plan-price">
                <strong>{plan.price}</strong>
                <p>{plan.id === 'pro' ? plan.billing : plan.priceNote}</p>
              </div>
              <PlanAction id={plan.id} />
              <div className="ndx-plan-highlight">
                {plan.id === 'pro' ? (
                  <>
                    <strong>{plan.annual}</strong>
                    <span>Save €298</span>
                  </>
                ) : (
                  <strong>{plan.billing}</strong>
                )}
              </div>
              {plan.id === 'assisted' ? (
                <ul className="ndx-plan-rates">
                  <li>
                    High-risk system <span>From €5,000</span>
                  </li>
                  <li>
                    Portfolio <span>From €8,000</span>
                  </li>
                  <li>
                    Monitoring <span>€199–€499 / month</span>
                  </li>
                </ul>
              ) : (
                <div className="ndx-plan-includes">
                  <ul className="ndx-plan-features">
                    {plan.features.map((feature) => (
                      <li key={feature}>
                        <Check size={17} aria-hidden />
                        {feature}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </article>
          ))}
        </div>
        <PlanComparison />
        <div className="ndx-pricing-help">
          <MarketingSubmitSystemLink
            source="pricing_saas"
            packageInterest="not_sure"
          >
            {openSignup
              ? 'Help me choose a plan'
              : 'Join the early access list'}
          </MarketingSubmitSystemLink>
        </div>
      </div>
    </section>
  );
}
