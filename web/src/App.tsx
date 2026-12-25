import { MotionConfig } from 'motion/react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Header } from './components/Header';
import { DispatchLoader } from './components/motion/DispatchLoader';
import { SplashCurtain } from './components/motion/SplashCurtain';
import { CustomerWindow } from './components/post-order/CustomerWindow';
import { KitchenWindow } from './components/post-order/KitchenWindow';
import { RiderWindow } from './components/post-order/RiderWindow';
import { BagDrawer } from './components/storefront/BagDrawer';
import { DishCustomizationModal } from './components/storefront/DishCustomizationModal';
import { FloatingBagBar } from './components/storefront/FloatingBagBar';
import { KitchenSwitchGuardModal } from './components/storefront/KitchenSwitchGuardModal';
import { Storefront } from './components/storefront/Storefront';
import { useOrderStore } from './store/orderStore';

export function App() {
  const {
    activeOrder,
    activePerspective,
    dispatchPhase,
    dispatchError,
    dismissDispatchError,
    returnToStorefront,
  } = useOrderStore();

  const viewKey = activeOrder ? `post-${activePerspective}` : 'storefront';

  return (
    <MotionConfig reducedMotion="user">
      <div className="tl-paper-grain" aria-hidden="true" />
      <SplashCurtain />
      <DispatchLoader
        phase={dispatchPhase}
        errorMessage={dispatchError}
        onDismissError={dismissDispatchError}
      />

      <Header />

      <ErrorBoundary onReset={returnToStorefront}>
        <div key={viewKey}>
          {!activeOrder ? (
            <Storefront />
          ) : activePerspective === 'customer' ? (
            <CustomerWindow />
          ) : activePerspective === 'kitchen' ? (
            <KitchenWindow />
          ) : (
            <RiderWindow />
          )}
        </div>
      </ErrorBoundary>

      <FloatingBagBar />
      <BagDrawer />
      <DishCustomizationModal />
      <KitchenSwitchGuardModal />
    </MotionConfig>
  );
}
export default App;
