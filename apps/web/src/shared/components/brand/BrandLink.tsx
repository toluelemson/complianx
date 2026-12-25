import { Link } from 'react-router-dom';

interface BrandLinkProps {
  to?: string;
  brandClassName?: string;
  className?: string;
  iconClassName?: string;
  imageClassName?: string;
  label?: string;
}

export function BrandLink({
  to = '/',
  brandClassName,
  className = 'flex items-center gap-3',
  iconClassName,
  imageClassName = 'h-6 w-6 rounded-xl',
  label = 'Neuraldocx',
}: BrandLinkProps) {
  return (
    <Link to={to} className={className} aria-label={label}>
      <div className={iconClassName}>
        <img
          src="/neuraldocx-mark.svg"
          alt=""
          className={imageClassName}
        />
      </div>
      <span className={brandClassName}>{label}</span>
    </Link>
  );
}
